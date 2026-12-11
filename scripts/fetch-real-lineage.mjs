// Downloads the pinned REAL lineage inputs listed in data/samples/real-sources.json (repo, commit, license).
//   node scripts/fetch-real-lineage.mjs           seed CSVs + Marquez OpenLineage events (no dbt needed)
//   node scripts/fetch-real-lineage.mjs --parse   also re-generates manifest.json and catalog.json with dbt
// --parse needs dbt-core + dbt-duckdb (`pip install dbt-duckdb`); set DBT=<path to dbt> if it is not on PATH.
// The generated files are committed, so the app, benchmark and CI never need the network or dbt.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { unzipSync } from "fflate";

const pins = JSON.parse(readFileSync("data/samples/real-sources.json", "utf8"));
const { jaffle_shop: jaffle, marquez } = pins;
const JAFFLE_OUT = "data/samples/dbt/jaffle_shop";

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}
function save(path, data) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  console.log("wrote", path);
}
const raw = (p, path) => `https://raw.githubusercontent.com/${p.repo}/${p.commit}/${path}`;

for (const file of jaffle.files) save(join(JAFFLE_OUT, file), await download(raw(jaffle, file)));
save(join("data/samples/marquez", basename(marquez.file)), await download(raw(marquez, marquez.file)));

if (process.argv.includes("--parse")) {
  const dir = "data/raw/jaffle_shop_duckdb";
  rmSync(dir, { recursive: true, force: true });
  const zip = unzipSync(await download(`https://codeload.github.com/${jaffle.repo}/zip/${jaffle.commit}`));
  for (const [name, bytes] of Object.entries(zip)) {
    if (!name.endsWith("/")) save(join(dir, name.split("/").slice(1).join("/")), bytes);
  }
  const dbt = process.env.DBT || "dbt";
  const env = { ...process.env, DBT_SEND_ANONYMOUS_USAGE_STATS: "false", DBT_VERSION_CHECK: "false" };
  const dbtRun = (command) => {
    const args = command.replace(/^dbt /, "").split(" ");
    console.log(`$ dbt ${args.join(" ")}`);
    const r = spawnSync(dbt, args, { cwd: dir, env, stdio: "inherit" });
    if (r.error || r.status) throw new Error(`dbt failed (${r.error?.message ?? `exit ${r.status}`}); install dbt-duckdb or set DBT=<path>`);
  };
  // dbt writes the absolute project path into root_path; the committed copy keeps no local paths.
  const scrub = (file) => {
    const doc = JSON.parse(readFileSync(file, "utf8"));
    const walk = (x) => {
      if (x && typeof x === "object") for (const k of Object.keys(x)) k === "root_path" ? (x[k] = ".") : walk(x[k]);
    };
    walk(doc);
    return JSON.stringify(doc);
  };
  const [parse, ...rest] = jaffle.commands;
  dbtRun(parse);
  save(join(JAFFLE_OUT, "manifest.json"), scrub(join(dir, "target/manifest.json")));
  for (const command of rest) dbtRun(command);
  save(join(JAFFLE_OUT, "catalog.json"), scrub(join(dir, "target/catalog.json")));
  console.log(`manifest.json: dbt parse at ${jaffle.repo}@${jaffle.commit} (${jaffle.dbt})`);
}
