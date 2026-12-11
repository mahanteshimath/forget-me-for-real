// Optional: downloads Synthea data into data/raw (gitignored).
//   node scripts/fetch-data.mjs                  the public Synthea CSV sample (default)
//   node scripts/fetch-data.mjs --generate 1000  runs the public Synthea generator (Java 17+, seed 42) for N patients
// Without Java the --generate request falls back to the public sample and says so. Set JAVA=<path to java> if it is not on PATH.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { zipSync } from "fflate";

const SAMPLE = {
  "synthea_sample_data_csv.zip": "https://synthetichealth.github.io/synthea-sample-data/downloads/latest/synthea_sample_data_csv_latest.zip",
};
// Pinned generator release (Apache-2.0); see data/samples/SOURCES.md.
const SYNTHEA_VERSION = "v4.0.0";
const SYNTHEA_JAR = `https://github.com/synthetichealth/synthea/releases/download/${SYNTHEA_VERSION}/synthea-with-dependencies.jar`;
const SEED = 42;
const REFERENCE_DATE = "20261201"; // fixed so the same seed gives the same population on any day

const have = (path) => access(path).then(() => true, () => false);
async function download(url, path) {
  if (await have(path)) return console.log("have", path);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  await writeFile(path, Buffer.from(await res.arrayBuffer()));
  console.log("got ", path);
}

await mkdir("data/raw", { recursive: true });
const at = process.argv.indexOf("--generate");
if (at >= 0) {
  const count = Number(process.argv[at + 1]) || 1000;
  const java = process.env.JAVA || "java";
  const javaOk = spawnSync(java, ["-version"], { stdio: "ignore" }).status === 0;
  if (!javaOk) {
    console.error(`Java 17+ not found (tried "${java}"), so Synthea cannot be generated here. Using the public Synthea sample instead; it has fewer patients than ${count}.`);
  } else {
    const jar = `data/raw/synthea-with-dependencies-${SYNTHEA_VERSION}.jar`;
    const out = `data/raw/synthea-${count}`;
    await download(SYNTHEA_JAR, jar);
    rmSync(out, { recursive: true, force: true });
    const args = ["-jar", jar, "-s", String(SEED), "-p", String(count), "-r", REFERENCE_DATE, "Massachusetts",
      `--exporter.baseDirectory=${out}`, "--exporter.csv.export=true", "--exporter.fhir.export=false", "--exporter.hospital.fhir.export=false", "--exporter.practitioner.fhir.export=false"];
    console.log(`$ ${java} ${args.join(" ")}`);
    const run = spawnSync(java, args, { stdio: "inherit" });
    if (run.status !== 0) throw new Error(`Synthea exited with ${run.status ?? run.error?.message}`);
    // The loader reads CSVs from a zip, like the public sample.
    const files = Object.fromEntries(readdirSync(join(out, "csv")).filter((f) => f.endsWith(".csv")).map((f) => [f, readFileSync(join(out, "csv", f))]));
    const zip = `data/raw/synthea_${count}_csv.zip`;
    writeFileSync(zip, zipSync(files, { level: 6 }));
    rmSync(out, { recursive: true, force: true });
    console.log(`wrote ${zip}: Synthea ${SYNTHEA_VERSION}, seed ${SEED}, ${count} living patients, reference date ${REFERENCE_DATE}`);
    process.exit(0);
  }
}
for (const [name, url] of Object.entries(SAMPLE)) await download(url, `data/raw/${name}`);
