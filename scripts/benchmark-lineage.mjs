// Record-only deletion vs graph trace, for every subject in the committed store. Writes docs/results.md.
// Reads data/forget-me-demo.rl read-only; simulations run on throwaway seeded copies in the temp folder.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "@relate/relate";
import { foldPaths, seed } from "../lib/shared.js";
import { SYNTHEA_ZIP, connectLineage, exportGraph, getLineage, getSubjects, run, syntheaLineage } from "../lib/lineage.js";

const COPY_KINDS = new Set(["derived", "embedding"]);
const conn = connectLineage();
const graph = exportGraph(conn);
const subjects = getSubjects(conn);
const dir = mkdtempSync(join(tmpdir(), "forget-me-bench-"));

// Fresh writable copy of the committed graph; an open store locks its file on Windows, so we seed instead of copying.
let n = 0;
function scratch() {
  const c = Database.open(join(dir, `s${n++}.rl`)).connect();
  seed((q, p) => c.query(q, p), graph);
  return c;
}
const stillThere = (c, ids) => c.query("MATCH (n:Entity) WHERE n.id IN $ids RETURN count(n) AS n", { ids }).rows[0].n;

const rows = [];
// Planted unmodeled copies (synthetic, no lineage edge). `planted` is ground truth for scoring only.
const plantedIds = graph.entities.filter((x) => x.planted).map((x) => x.id);
const unmodeled = { recordOnly: 0, trace: 0, similarity: new Set(), falsePositives: [] };
try {
  for (const s of subjects) {
    const { nodes } = getLineage(conn, s.id);
    const records = nodes.filter((x) => x.kind === "record");
    const copies = nodes.filter((x) => COPY_KINDS.has(x.kind));
    const systems = nodes.filter((x) => x.kind === "store" || x.kind === "consumer");
    unmodeled.trace += nodes.filter((x) => plantedIds.includes(x.id)).length;
    for (const r of run(conn, "suspected_copies", { subject: s.id }).rows) {
      if (plantedIds.includes(r.id)) unmodeled.similarity.add(r.id);
      else unmodeled.falsePositives.push(`${s.title}: ${r.title}`);
    }

    // Baseline: delete the subject's records only, then ask the graph what is left.
    const naive = scratch();
    naive.query("MATCH (:Subject {id: $subject})-[:HAS_RECORD]->(r) DETACH DELETE r", { subject: s.id });
    const naiveLeft = stillThere(naive, copies.map((x) => x.id));
    unmodeled.recordOnly += plantedIds.length - stillThere(naive, plantedIds);
    const [naiveVerify] = run(naive, "verify", { subject: s.id }).rows;

    // Forget Me: apply the graph plan, then re-trace.
    const plan = scratch();
    run(plan, "simulate_erasure", { subject: s.id });
    const [verify] = run(plan, "verify", { subject: s.id }).rows;
    const shared = run(conn, "shared_chunks", { subject: s.id }).rows;
    const kept = stillThere(plan, copies.map((x) => x.id));
    assert.equal(verify.erasablePaths, 0, `${s.title}: no erasable path should remain`);
    assert.equal(kept, new Set(shared.map((r) => r.id)).size, `${s.title}: only shared chunks should survive, for the other subject`);

    rows.push({
      subject: s.title,
      records: records.length,
      copies: copies.length,
      systems: systems.length,
      naiveFound: records.length,
      naiveLeft,
      naiveTracePaths: naiveVerify.erasablePaths,
      graphFound: records.length + copies.length,
      shared: new Set(shared.map((r) => r.id)).size,
      retention: run(conn, "retention_blocks", { subject: s.id }).rows.length,
      blind: run(conn, "blind_spots", { subject: s.id }).rows.length,
      erasable: verify.erasablePaths,
      restricted: verify.restrictedPaths,
    });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
// Thresholds: every planted copy must be found, with at most one false positive across all subjects.
const found = unmodeled.similarity.size, fps = unmodeled.falsePositives.length;
assert.equal(found, plantedIds.length, `suspected_copies recall ${found}/${plantedIds.length}`);
assert(fps <= 1, `suspected_copies false positives ${fps} > 1: ${unmodeled.falsePositives.join("; ")}`);

// Median of 30 warm runs per query on the featured subject, timed by Relate itself (consume().elapsedMs).
const featured = subjects.find((s) => s.featured);
const PARAMS = {
  trace: { subject: featured.id }, blast_radius: { node: "vector-index" }, shared_chunks: { subject: featured.id },
  retention_blocks: { subject: featured.id }, deletion_order: { subject: featured.id }, blind_spots: { subject: featured.id },
  holders: { store: "vector-index" }, search: { text: "diabetes" }, verify: { subject: featured.id },
  suspected_copies: { subject: featured.id }, subjects: {},
};
const median = (xs) => xs.toSorted((a, b) => a - b)[xs.length >> 1];
const timings = Object.entries(PARAMS).map(([name, params]) => {
  run(conn, name, params);
  const ms = Array.from({ length: 30 }, () => run(conn, name, params).consume().elapsedMs);
  return { name, rows: run(conn, name, params).rows.length, ms: median(ms) };
});

const sum = (key) => rows.reduce((t, r) => t + r[key], 0);
const totalObjects = sum("records") + sum("copies");
const pct = (a, b) => `${Math.round((100 * a) / b)}%`;

// Scaling: rebuild the graph from the Synthea sample at bigger sizes, each on its own temp store.
// Needs the raw sample (`npm run fetch-data`); without it the previous Scaling section is kept as is.
const SCALE_QUERIES = ["trace", "deletion_order", "suspected_copies", "verify"];
let scaling = existsSync("docs/results.md") ? readFileSync("docs/results.md", "utf8").match(/## Scaling[\s\S]*?(?=\n## )/)?.[0] : undefined;
if (existsSync(SYNTHEA_ZIP)) {
  const scaleDir = mkdtempSync(join(tmpdir(), "forget-me-scale-"));
  const out = [];
  try {
    for (const n of [12, 50, 100]) {
      const data = syntheaLineage(SYNTHEA_ZIP, n);
      const c = Database.open(join(scaleDir, `s${n}.rl`)).connect();
      seed((q, p) => c.query(q, p), data);
      const subs = getSubjects(c);
      const planted = new Set(data.entities.filter((x) => x.planted).map((x) => x.id));
      const ms = Object.fromEntries(SCALE_QUERIES.map((q) => [q, []]));
      const found = new Set();
      let records = 0, copies = 0, fp = 0;
      for (const q of SCALE_QUERIES) run(c, q, { subject: subs[0].id }); // warm the plan cache
      for (const s of subs) {
        const t = run(c, "trace", { subject: s.id });
        const { nodes } = foldPaths(t.rows, 0);
        ms.trace.push(t.consume().elapsedMs);
        records += nodes.filter((x) => x.kind === "record").length;
        copies += nodes.filter((x) => COPY_KINDS.has(x.kind)).length;
        for (const q of SCALE_QUERIES.slice(1)) {
          const r = run(c, q, { subject: s.id });
          if (q === "suspected_copies") for (const { id } of r.rows) planted.has(id) ? found.add(id) : fp++;
          ms[q].push(r.consume().elapsedMs);
        }
      }
      const counts = c.query("MATCH (n:Entity) WITH count(n) AS nodes MATCH ()-[r]->() RETURN nodes, count(r) AS rels").rows[0];
      out.push({ n: subs.length, ...counts, records, copies, found: found.size, planted: planted.size, fp, ms });
    }
  } finally {
    rmSync(scaleDir, { recursive: true, force: true });
  }
  const med = (xs) => median(xs).toFixed(2);
  scaling = `## Scaling (same model, more Synthea subjects)

Each row rebuilds the graph from the public Synthea sample with \`syntheaLineage(zip, n)\` (\`SUBJECTS=n\` for \`npm run build-demo\`)
and seeds a temp store. The sample has ${out.at(-1).n} patients that pass the demo's filter (alive, 3+ encounters, medications), so
${out.at(-1).n} is the largest size measured; 1,000 subjects would need a bigger Synthea run, which was not done. Timings are
medians over every subject in that graph (one run each after a warm-up), embedded Relate in Node on the same machine.
The planted orphans always belong to that graph's featured subject.

| Subjects | Nodes | Relationships | Record-only finds | Graph finds | Planted orphans found | False positives | trace ms | deletion_order ms | suspected_copies ms | verify ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${out.map((r) => `| ${r.n} | ${r.nodes} | ${r.rels} | ${r.records} / ${r.records + r.copies} (${pct(r.records, r.records + r.copies)}) | ${r.records + r.copies} / ${r.records + r.copies} | ${r.found} / ${r.planted} | ${r.fp} | ${med(r.ms.trace)} | ${med(r.ms.deletion_order)} | ${med(r.ms.suspected_copies)} | ${med(r.ms.verify)} |`).join("\n")}

These are the only sizes measured. They show per-request queries stay interactive as the graph grows ${Math.round(out.at(-1).nodes / out[0].nodes)}x; they say nothing about
millions of subjects or about stores other than Relate's single-file mode.
`;
}
const md = `# Results: record-only deletion vs graph trace

Generated by \`npm run benchmark\` (scripts/benchmark-lineage.mjs) from the committed store \`data/forget-me-demo.rl\`
(${graph.nodes} nodes, ${graph.relationships} relationships, ${subjects.length} Synthea subjects).
Node ${process.version}, ${cpus()[0].model.trim()}, ${new Date().toISOString().slice(0, 10)}.
Demo video: https://youtu.be/VBrTxx3J8bY

**What is compared.** *Record-only* is the usual erasure: delete the rows tied to the patient (\`HAS_RECORD\`).
*Forget Me* is the graph plan: \`simulate_erasure.cypher\` on a throwaway copy, then \`verify.cypher\`.
Both run on temp copies seeded from the committed graph; the committed store is opened read-only.
The derived copies are modeled (notes, embeddings, training rows, CRM profiles, mart rows built from real Synthea rows),
so these numbers measure the method on this model, not any real hospital.

## Headline

| | Record-only delete | Forget Me (graph trace) |
| --- | ---: | ---: |
| Personal-data objects found (records + derived copies) | **${sum("naiveFound")} / ${totalObjects}** (${pct(sum("naiveFound"), totalObjects)}) | **${sum("graphFound")} / ${totalObjects}** (${pct(sum("graphFound"), totalObjects)}) |
| Derived copies left in stores after the delete | ${sum("naiveLeft")} of ${sum("copies")} | ${sum("shared")} (shared chunks, kept for the other patient and queued for redaction) |
| Paths a re-trace can still see from the patient | ${sum("naiveTracePaths")} (the orphans are invisible: the false "done") | ${sum("erasable")} erasable, ${sum("restricted")} restricted under retention |
| Shared-chunk conflicts caught (would damage another patient) | 0 | ${sum("shared")} |
| Retention blocks found (restrict, don't erase) | 0 | ${sum("retention")} |
| Blind-spot readers flagged (read a store, no lineage) | 0 | ${sum("blind")} |

## Unmodeled copies (no lineage edge)

${plantedIds.length} synthetic orphan objects were planted for the featured subject (a notebook CSV, an analytics extract, a cached chatbot
transcript, a CRM note, a support ticket) in 3 stores. They mention the person but nothing links them to the person.
\`suspected_copies.cypher\` fuses full-text search on the subject's identifiers with a toy local embedding, then keeps
matches that name the last name plus one more identifier and that no lineage path reaches. It runs for all ${subjects.length} subjects.

| Method | Unmodeled copies found |
| --- | ---: |
| Record-only delete | ${unmodeled.recordOnly} / ${plantedIds.length} |
| Lineage trace | ${unmodeled.trace} / ${plantedIds.length} |
| Similarity search (\`suspected_copies\`) | ${found} / ${plantedIds.length} |
| False positives (other subjects' data flagged, all ${subjects.length} subjects) | ${fps} |

The benchmark fails if recall drops below ${plantedIds.length}/${plantedIds.length} or false positives exceed 1. The orphans are planted, so this
shows the query works on this model; real recall depends on how stray copies are worded.

## Per subject

| Subject | Records | Derived copies | Systems | Record-only finds | Copies orphaned by record-only | Graph finds | Shared | Retention | Blind spots | After plan: erasable / restricted paths |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${rows.map((r) => `| ${r.subject} | ${r.records} | ${r.copies} | ${r.systems} | ${r.naiveFound} | ${r.naiveLeft} | ${r.graphFound} | ${r.shared} | ${r.retention} | ${r.blind} | ${r.erasable} / ${r.restricted} |`).join("\n")}

## Query timings (featured subject ${featured.title}, median of 30 warm runs, embedded Relate in Node)

| Query (cypher/*.cypher) | Rows | Median ms |
| --- | ---: | ---: |
${timings.map((t) => `| ${t.name} | ${t.rows} | ${t.ms.toFixed(2)} |`).join("\n")}

Timings are for a ${graph.nodes}-node / ${graph.relationships}-relationship store on one laptop. They show the queries are interactive at this size;
they are not a scaling claim. The browser runs the same files in Relate WASM and shows its own timings live.
${scaling ? `\n${scaling}` : ""}
## Limits

The graph trace only knows what is modeled. \`suspected_copies\` adds a content search for copies with no lineage, but it only
sees stores loaded into this graph, uses a toy embedding (character trigrams, not meaning) and a hand-set threshold.
Neither can see third-party backups or decide whether trained model weights need remediation.
A "0 erasable paths" result means the modeled plan is complete, not that data is gone.
`;
mkdirSync("docs", { recursive: true });
writeFileSync("docs/results.md", md);

// The same numbers go into README.md and docs/devpost.md between markers, so no result is hand-typed.
const pick = (name) => `\`${name}\` ${timings.find((t) => t.name === name).ms.toFixed(1)} ms`;
const summary = `${md.match(/\| \| Record-only delete[\s\S]*?\n\n/)[0]}Unmodeled copies (${plantedIds.length} planted, no lineage edge): record-only ${unmodeled.recordOnly}/${plantedIds.length}, lineage trace ${unmodeled.trace}/${plantedIds.length}, similarity search (\`suspected_copies\`) ${found}/${plantedIds.length}, ${fps} false positives across all ${subjects.length} subjects.

Query medians for ${featured.title} on the ${graph.nodes}-node / ${graph.relationships}-relationship store (embedded Relate in Node, one laptop, median of 30 warm runs): ${["trace", "deletion_order", "suspected_copies", "verify", "search"].map(pick).join(", ")}. Scaling to more subjects is measured in [docs/results.md](https://github.com/mahanteshimath/forget-me-for-real/blob/main/docs/results.md#scaling-same-model-more-synthea-subjects); these are not claims beyond the sizes measured.
`;
for (const file of ["README.md", "docs/devpost.md"]) {
  const text = readFileSync(file, "utf8");
  const next = text.replace(/(<!-- benchmark:start -->)[\s\S]*?(<!-- benchmark:end -->)/, `$1\n${summary}$2`);
  if (next === text && !text.includes(summary)) throw new Error(`${file}: missing <!-- benchmark:start/end --> markers`);
  writeFileSync(file, next);
}
console.log(md.split("## Per subject")[0]);
