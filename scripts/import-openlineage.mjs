// Imports OpenLineage RunEvents into a TEMP copy of the demo graph and shows what the subject's trace gained.
// Usage: node scripts/import-openlineage.mjs [dir-or-file ...] [--subject subject-43dbb5e5]
// The committed store is only read (exported); every write goes to a seeded temp store that is removed afterwards.
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "@relate/relate";
import { seed } from "../lib/shared.js";
import { connectLineage, exportGraph, run } from "../lib/lineage.js";
import { rowsFromEvents } from "../lib/openlineage.js";

const args = process.argv.slice(2);
const at = args.indexOf("--subject");
const subject = at >= 0 ? args.splice(at, 2)[1] : "subject-43dbb5e5";
const files = (args.length ? args : ["data/samples/openlineage"]).flatMap((p) =>
  statSync(p).isDirectory() ? readdirSync(p).filter((f) => f.endsWith(".json")).sort().map((f) => join(p, f)) : [p]
);
const events = files.map((f) => JSON.parse(readFileSync(f, "utf8")));
const rows = rowsFromEvents(events);

const dir = mkdtempSync(join(tmpdir(), "forget-me-openlineage-"));
const db = Database.open(join(dir, "import.rl"));
const conn = db.connect();
try {
  seed((q, p) => conn.query(q, p), exportGraph(connectLineage()));
  const edgeKeys = () =>
    new Set(run(conn, "trace", { subject }).rows.flatMap((r) => r.pathEdges.map((e) => `${e.from} -[${e.type}]-> ${e.to}`)));
  const before = edgeKeys();
  const written = run(conn, "import_openlineage", { rows }).rows;
  const added = [...edgeKeys()].filter((k) => !before.has(k)).sort();

  console.log(`Read ${events.length} OpenLineage RunEvents from ${files.length} file(s) -> ${rows.length} input/output pairs.`);
  for (const w of written) console.log(`  ${w.input} --[${w.job}]--> ${w.output} @ ${w.store}`);
  console.log(`\ntrace.cypher for ${subject}: ${before.size} edges before, ${before.size + added.length} after. New edges:`);
  for (const k of added) console.log(`  + ${k}`);
  if (!added.length) throw new Error("No new lineage reached the subject; check dataset names against lineage ids.");
} finally {
  conn.close?.();
  db.close?.();
  rmSync(dir, { recursive: true, force: true });
}
