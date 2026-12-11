// Record-only deletion vs graph trace, for every subject in the committed store. Writes docs/results.md.
// Reads data/forget-me-demo.rl read-only; simulations run on throwaway in-memory seeded copies.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Database } from "@relate/relate";
import { foldPaths, seed } from "../lib/shared.js";
import { groupRecipients } from "../lib/legal.js";
import { jaffleGraph } from "../lib/dbt.js";
import { marquezGraph } from "../lib/openlineage.js";
import { SYNTHEA_ZIP, connectLineage, exportGraph, getLineage, getSubjects, patientCount, run, syntheaLineage } from "../lib/lineage.js";

const COPY_KINDS = new Set(["derived", "embedding"]);
const conn = connectLineage();
const graph = exportGraph(conn);
const subjects = getSubjects(conn);

// Fresh writable in-memory copy of the committed graph.
function scratch() {
  const c = Database.open(":memory:").connect();
  seed((q, p) => c.query(q, p), graph);
  return c;
}
const stillThere = (c, ids) => c.query("MATCH (n:Entity) WHERE n.id IN $ids RETURN count(n) AS n", { ids }).rows[0].n;

const rows = [];
// Planted unmodeled copies (synthetic, no lineage edge). `planted` is ground truth for scoring only.
const plantedIds = graph.entities.filter((x) => x.planted).map((x) => x.id);
const unmodeled = { recordOnly: 0, trace: 0, similarity: new Set(), falsePositives: [] };
{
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
      recipients: groupRecipients(run(conn, "recipient_notices", { subject: s.id }).rows).length,
      erasable: verify.erasablePaths,
      restricted: verify.restrictedPaths,
    });
  }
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

// Real metadata: lineage edges that come from a dbt manifest and from Marquez's OpenLineage events, not from our model.
// Everything runs on in-memory stores. Per-customer objects are disjoint, so one store can take every customer's erasure.
function realMetadata(graph) {
  const seeded = () => {
    const c = Database.open(":memory:").connect();
    seed((q, p) => c.query(q, p), graph);
    return c;
  };
  const read = seeded();
  const subs = graph.entities.filter((e) => e.kind === "subject");
  const featuredSubject = subs.find((e) => e.featured);
  const kinds = (id) => run(read, "real_lineage_trace", { subject: id }).rows;
  const totals = { records: 0, copies: 0, consumers: 0 };
  for (const s of subs) {
    const nodes = getLineage(read, s.id).nodes;
    totals.records += nodes.filter((n) => n.kind === "record").length;
    totals.copies += nodes.filter((n) => n.kind === "derived").length;
    totals.consumers += nodes.filter((n) => n.kind === "consumer").length;
  }
  const reached = kinds(featuredSubject.id);
  // Independent check: walk the table-level edges in JS and compare with what the Cypher found.
  const recordIds = new Set(graph.relations.filter(([a, , t]) => a === featuredSubject.id && t === "HAS_RECORD").map(([, b]) => b));
  const homes = new Set(graph.entities.filter((e) => recordIds.has(e.id)).map((e) => e.dbtNode));
  const walk = new Set(homes);
  for (const id of walk) for (const [from, to] of graph.lineage.edges) if (from === id && !homes.has(to)) walk.add(to);
  const exposuresReached = graph.lineage.exposures.filter((x) => x.dependsOn.some((d) => walk.has(d) && !homes.has(d))).length;
  assert.equal(reached.filter((r) => r.kind === "derived").length, walk.size - homes.size, "Cypher and the JS walk should reach the same models");
  assert.equal(reached.filter((r) => r.kind === "consumer").length, exposuresReached, "Cypher and the JS walk should reach the same exposures");

  // Source-only delete vs the graph plan, for every customer, on two scratch stores.
  const copyIds = graph.entities.filter((e) => e.kind === "derived").map((e) => e.id);
  const naive = seeded();
  naive.query("MATCH (:Subject)-[:HAS_RECORD]->(r) DETACH DELETE r");
  const naiveLeft = stillThere(naive, copyIds);
  assert.equal(naiveLeft, totals.copies, "a source-only delete should leave every derived copy in place");
  const plan = seeded();
  for (const s of subs) run(plan, "simulate_erasure", { subject: s.id });
  const erasable = subs.reduce((t, s) => t + run(plan, "verify", { subject: s.id }).rows[0].erasablePaths, 0);
  assert.equal(erasable, 0, "no erasable path should remain after the simulated erasure");
  assert.equal(stillThere(plan, copyIds), 0, "the graph plan should remove every per-customer copy");
  const models = reached.filter((r) => r.kind === "derived");
  return {
    meta: graph.meta, customers: subs.length, featured: featuredSubject.title, ...totals,
    reachedModels: models.length, reachedTables: models.filter((m) => m.materialized !== "view").length, reachedViews: models.filter((m) => m.materialized === "view").length,
    reachedExposures: reached.filter((r) => r.kind === "consumer").length,
    reachedPersonal: models.filter((m) => m.personalColumns.length).length,
    naiveLeft, erasable, nodes: graph.entities.length, relationships: graph.relations.length,
  };
}
const real = { jaffle: realMetadata(jaffleGraph()), marquez: realMetadata(marquezGraph()) };

// Scaling: rebuild the graph from Synthea data at bigger sizes, each on its own temp store.
// Rows 12-100 need the public sample (`npm run fetch-data`); the 1,000-patient row needs a generated run
// (`node scripts/fetch-data.mjs --generate 1000`, Java 17). Without a source, its previous section or row is kept as is.
const SCALE_QUERIES = ["trace", "deletion_order", "suspected_copies", "verify"];
const BIG_ZIP = resolve("data/raw/synthea_1000_csv.zip");
const previous = existsSync("docs/results.md") ? readFileSync("docs/results.md", "utf8") : "";
const keptSection = (heading) => previous.match(new RegExp(`## ${heading}[\\s\\S]*?(?=\\n## )`))?.[0];
let scaling = keptSection("Scaling");
let precision = keptSection("Suspected copies at scale");
if (existsSync(SYNTHEA_ZIP)) {
  const scaleDir = mkdtempSync(join(tmpdir(), "forget-me-scale-"));
  const out = [];
  const sizes = [[SYNTHEA_ZIP, 12], [SYNTHEA_ZIP, 50], [SYNTHEA_ZIP, 100], ...(existsSync(BIG_ZIP) ? [[BIG_ZIP, 1000]] : [])];
  try {
    for (const [zip, n] of sizes) {
      const data = syntheaLineage(zip, n);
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
          // A hit counts as found only for the subject it was planted for; on anyone else it is a false positive.
          if (q === "suspected_copies") for (const { id } of r.rows) planted.has(id) && s.featured ? found.add(id) : fp++;
          ms[q].push(r.consume().elapsedMs);
        }
      }
      const counts = c.query("MATCH (n:Entity) WITH count(n) AS nodes MATCH ()-[r]->() RETURN nodes, count(r) AS rels").rows[0];
      out.push({ n: subs.length, ...counts, records, copies, found: found.size, planted: planted.size, fp, ms, zip });
    }
  } finally {
    rmSync(scaleDir, { recursive: true, force: true });
  }
  const med = (xs) => median(xs).toFixed(2);
  const rowText = (r) => `| ${r.n} | ${r.nodes} | ${r.rels} | ${r.records} / ${r.records + r.copies} (${pct(r.records, r.records + r.copies)}) | ${r.records + r.copies} / ${r.records + r.copies} | ${r.found} / ${r.planted} | ${r.fp} | ${med(r.ms.trace)} | ${med(r.ms.deletion_order)} | ${med(r.ms.suspected_copies)} | ${med(r.ms.verify)} |`;
  const generated = out.find((r) => r.zip === BIG_ZIP);
  // Without the generated data, keep the previous large row instead of silently dropping it.
  const keptRows = generated ? [] : (scaling?.match(/^\| (\d+) \|.*$/gm) ?? []).filter((l) => Number(l.split("|")[1]) > 100);
  const publicRows = out.filter((r) => r.zip === SYNTHEA_ZIP);
  scaling = `## Scaling (same model, more Synthea subjects)

Each row rebuilds the graph from Synthea data with \`syntheaLineage(zip, n)\` (\`SUBJECTS=n\` for \`npm run build-demo\`)
and seeds a temp store. Rows up to ${publicRows.at(-1).n} come from the public Synthea sample (${patientCount(SYNTHEA_ZIP)} patients, ${publicRows.at(-1).n} of them pass the demo's
filter: alive, 3+ encounters, medications). ${generated
    ? `The ${generated.n}-subject row comes from a run of the public Synthea generator (v4.0.0, Java 17, seed 42, reference date 20261201,
\`node scripts/fetch-data.mjs --generate 1000\`): ${patientCount(BIG_ZIP).toLocaleString("en-US")} patients generated (1,000 living plus those who died), ${generated.n} pass the filter.`
    : "The largest row was measured earlier from a generated Synthea run (`node scripts/fetch-data.mjs --generate 1000`, Java 17) and is kept as is; it was not re-measured in this run."}
Timings are medians over every subject in that graph (one run each after a warm-up), embedded Relate in Node on the same machine.
The planted orphans always belong to that graph's featured subject, so "false positives" here counts any other subject flagged on any object.

| Subjects | Nodes | Relationships | Record-only finds | Graph finds | Planted orphans found | False positives | trace ms | deletion_order ms | suspected_copies ms | verify ms |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
${[...out.map(rowText), ...keptRows].join("\n")}

These are the only sizes measured. They show per-request queries stay interactive as the graph grows ${Math.round((generated ?? out.at(-1)).nodes / out[0].nodes)}x; they say nothing about
millions of subjects or about stores other than Relate's single-file mode.
`;
}
// Precision at scale: plant the same five stray copies for EVERY subject of the big generated population. The population
// (names, towns, birth dates, conditions) is Synthea's; only the five orphan templates are ours. Another subject's orphan
// showing up in a subject's suspected copies is a false positive, which real surname/town/condition collisions produce.
let precisionStats = JSON.parse(precision?.match(/<!-- stats:(.*?) -->/)?.[1] ?? "null");
if (existsSync(BIG_ZIP)) {
  const data = syntheaLineage(BIG_ZIP, 1000, { plant: "all" });
  const c = Database.open(":memory:").connect();
  seed((q, p) => c.query(q, p), data);
  const people = data.entities.filter((e) => e.kind === "subject");
  const owner = new Map(data.entities.filter((e) => e.owner).map((e) => [e.id, e.owner]));
  const groupInto = (items, key) => items.reduce((m, x) => m.set(key(x), [...(m.get(key(x)) ?? []), x]), new Map());
  const owned = groupInto([...owner].map(([id, who]) => ({ id, who })), (o) => o.who);
  const ids = new Map(people.map((p) => [p.id, p.identifiers]));
  const kindOf = (id) => id.replace(/^orphan-/, "").replace(/-[0-9a-f]{8}$/, "");
  const cause = {}, missedBy = {}, withFp = new Set(), ms = [];
  let tp = 0, fp = 0;
  for (const s of people) {
    const r = run(c, "suspected_copies", { subject: s.id });
    ms.push(r.consume().elapsedMs);
    const hit = new Set();
    for (const row of r.rows) {
      if (owner.get(row.id) === s.id) { tp++; hit.add(row.id); }
      else if (owner.has(row.id)) {
        fp++;
        withFp.add(s.id);
        const [aFirst, aLast] = ids.get(owner.get(row.id));
        const [first, last, birth, town] = s.identifiers;
        const why = aFirst === first && aLast === last ? "same first and last name"
          : row.matched.includes(town) ? "same last name + same town" : row.matched.includes(birth) ? "same last name + same birth date" : "same last name + a shared condition";
        cause[why] = (cause[why] ?? 0) + 1;
      }
    }
    for (const o of owned.get(s.id) ?? []) if (!hit.has(o.id)) missedBy[kindOf(o.id)] = (missedBy[kindOf(o.id)] ?? 0) + 1;
  }
  const byLast = groupInto(people, (p) => p.identifiers[1]);
  const sharing = people.filter((p) => byLast.get(p.identifiers[1]).length > 1);
  const names = groupInto(people, (p) => `${p.identifiers[0]} ${p.identifiers[1]}`);
  assert.equal(tp + Object.values(missedBy).reduce((t, x) => t + x, 0), owner.size, "every planted orphan is either found or missed");
  assert.equal(Object.values(cause).reduce((t, x) => t + x, 0), fp, "every false positive has a cause");
  precisionStats = {
    subjects: people.length, planted: owner.size, tp, fp, withFp: withFp.size, cause, missedBy,
    sharingLast: sharing.length, sharingLastWithFp: sharing.filter((p) => withFp.has(p.id)).length,
    fullNameCollisions: [...names.values()].filter((g) => g.length > 1).length,
    medianMs: Number(median(ms).toFixed(1)), maxMs: Number(Math.max(...ms).toFixed(0)), nodes: data.entities.length, patients: patientCount(BIG_ZIP),
  };
}
let precisionLine = "";
if (precisionStats) {
  const p = precisionStats;
  const n = (x) => x.toLocaleString("en-US");
  precisionLine = ` At scale (${n(p.subjects)} generated Synthea subjects, ${n(p.planted)} planted orphans): planted recall ${(100 * p.tp / p.planted).toFixed(1)}%, ${n(p.fp)} false positives from shared surnames (precision ${(100 * p.tp / (p.tp + p.fp)).toFixed(1)}%), ${n(p.withFp)} subjects (${(100 * p.withFp / p.subjects).toFixed(1)}%) with at least one.`;
  precision = `## Suspected copies at scale (precision on a population we did not write)

The five stray-copy texts are templates written for this demo (*planted*), so recall below measures the query on those templates. What is real
is the population they are matched against: ${n(p.subjects)} Synthea subjects (v4.0.0, seed 42; ${n(p.patients)} patients generated, ${n(p.subjects)} pass the demo's filter) with their real
names, towns, birth dates and conditions, so name collisions are not hand-picked. Here the same five orphans are planted for **every** subject
(${n(p.planted)} planted objects) and each subject's \`suspected_copies\` is run. Another subject's orphan in the result is a false positive.

| Measure | Result |
| --- | ---: |
| Subjects / planted orphans (${n(p.nodes)}-node graph) | ${n(p.subjects)} / ${n(p.planted)} |
| Planted recall (a subject's own orphans found) | ${n(p.tp)} / ${n(p.planted)} (${(100 * p.tp / p.planted).toFixed(1)}%) |
| False positives (another subject's orphan flagged) | ${n(p.fp)} |
| Precision | ${(100 * p.tp / (p.tp + p.fp)).toFixed(1)}% |
| Subjects with at least one false positive | ${n(p.withFp)} of ${n(p.subjects)} (${(100 * p.withFp / p.subjects).toFixed(1)}%) |
| Subjects who share a last name with another subject | ${n(p.sharingLast)}; ${n(p.sharingLastWithFp)} of them (${(100 * p.sharingLastWithFp / p.sharingLast).toFixed(1)}%) had a false positive |
| Pairs of subjects with the same first and last name | ${p.fullNameCollisions} |
| False positives by cause | ${Object.entries(p.cause).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}: ${n(v)}`).join("; ") || "none"} |
| Own orphans not returned, by template | ${Object.entries(p.missedBy).map(([k, v]) => `${k}: ${v}`).join("; ") || "none"} |
| \`suspected_copies\` per subject | median ${p.medianMs} ms, max ${p.maxMs} ms |

The gate (last name plus one other identifier) lets a shared surname through when the two people also share a town, a birth date or a condition from their top three; the split is in the table.
They are suspicions to investigate, never proof. An untested way to tighten it: also require the first name or the birth date. The committed 12-subject store and its thresholds were not changed.
Not a claim about other populations or real stray-copy wording.
<!-- stats:${JSON.stringify(p)} -->
`;
}
const J = real.jaffle, M = real.marquez;
const repoLink = (r) => `[${r.meta.source.repo}](https://github.com/${r.meta.source.repo}/tree/${r.meta.source.commit}) @ \`${r.meta.source.commit.slice(0, 7)}\`, ${r.meta.source.license}`;
const edgeText = (r) => `${r.meta.lineageEdges} lineage + ${r.meta.placementEdges} \`STORED_IN\``;
const colText = (r) => `${r.meta.directColumns} direct + ${r.meta.linkableColumns} linkable`;
const reachedText = (r) => `${r.reachedModels} (${r.reachedTables} tables, ${r.reachedViews} views) for ${r.featured}`;
const realTable = `| | jaffle_shop (dbt manifest) | Marquez food_delivery (OpenLineage events) |
| --- | ---: | ---: |
| Source | ${repoLink(J)} | ${repoLink(M)} |
| Models / datasets built by a job | ${J.meta.models} (${J.meta.tables} tables, ${J.meta.views} views) | ${M.meta.models} |
| Source tables (seeds, or datasets no job feeds) | ${J.meta.sourceTables} | ${M.meta.sourceTables} |
| Lineage edges imported | ${edgeText(J)} | ${edgeText(M)} |
| Exposures / jobs that only read | ${J.meta.exposures} | ${M.meta.exposures} |
| Personal-data columns detected (name, tag or "PII" in the description) | ${colText(J)} | ${colText(M)} |
| Downstream models reached from one customer's source rows | ${reachedText(J)} | ${reachedText(M)} |
| Exposures / jobs reached | ${J.reachedExposures} | ${M.reachedExposures} |
| Reached models that carry a personal-data column | ${J.reachedPersonal} of ${J.reachedModels} | ${M.reachedPersonal} of ${M.reachedModels} |
| A source-only delete misses (that customer) | ${J.reachedModels} of ${J.reachedModels} | ${M.reachedModels} of ${M.reachedModels} |
| All ${J.customers} customers: copies left after a source-only delete | ${J.naiveLeft} of ${J.copies} | ${M.naiveLeft} of ${M.copies} (${M.customers} customer) |
| After the graph plan: copies left, erasable paths | 0, ${J.erasable} | 0, ${M.erasable} |
`;
const realNote = `The edges are the projects' own metadata: dbt's \`depends_on\` and Marquez's RunEvent inputs and outputs, read by \`lib/dbt.js\` and \`lib/openlineage.js\`.
What we add: which customer's rows sit in which source table (jaffle_shop: the seed CSVs' own \`user_id\` and \`order_id\` keys; Marquez: one synthetic customer in \`public.customers\`)
and the assumption that every model reading that source holds the customer's rows. Graphs (${J.nodes} nodes / ${J.relationships} relationships for jaffle_shop, ${M.nodes} / ${M.relationships} for Marquez)
are built in memory by \`cypher/real_lineage_trace.cypher\` and the existing plan queries; no store file is written.`;
const md = `# Results: record-only deletion vs graph trace

Generated by \`npm run benchmark\` (scripts/benchmark-lineage.mjs) from the committed store \`data/forget-me-demo.rl\`
(${graph.nodes} nodes, ${graph.relationships} relationships, ${subjects.length} Synthea subjects).
Node ${process.version}, ${cpus()[0].model.trim()}, ${new Date().toISOString().slice(0, 10)}.
Demo video: https://youtu.be/ohNtJsmpNi8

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
| Third-party recipients to notify under GDPR Art. 19 (with a proof path) | 0 | ${sum("recipients")} |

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

## Real metadata (real lineage edges, not hand-modeled)

${realTable}
${realNote}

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
${scaling ? `\n${scaling}` : ""}${precision ? `\n${precision}` : ""}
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
const summary = `${md.match(/\| \| Record-only delete[\s\S]*?\n\n/)[0]}Unmodeled copies (${plantedIds.length} planted, no lineage edge): record-only ${unmodeled.recordOnly}/${plantedIds.length}, lineage trace ${unmodeled.trace}/${plantedIds.length}, similarity search (\`suspected_copies\`) ${found}/${plantedIds.length}, ${fps} false positives across all ${subjects.length} subjects.${precisionLine}

Query medians for ${featured.title} on the ${graph.nodes}-node / ${graph.relationships}-relationship store (embedded Relate in Node, one laptop, median of 30 warm runs): ${["trace", "deletion_order", "suspected_copies", "verify", "search"].map(pick).join(", ")}. Scaling to more subjects is measured in [docs/results.md](https://github.com/mahanteshimath/forget-me-for-real/blob/main/docs/results.md#scaling-same-model-more-synthea-subjects); these are not claims beyond the sizes measured.
`;
for (const file of ["README.md", "docs/devpost.md"]) {
  const text = readFileSync(file, "utf8");
  const inject = (s, name, body) => s.replace(new RegExp(`(<!-- ${name}:start -->)[\\s\\S]*?(<!-- ${name}:end -->)`), `$1\n${body}$2`);
  let next = inject(text, "benchmark", summary);
  if (next === text && !text.includes(summary)) throw new Error(`${file}: missing <!-- benchmark:start/end --> markers`);
  next = inject(next, "real", `${realTable}\n${realNote}\n`);
  if (!next.includes(realTable)) throw new Error(`${file}: missing <!-- real:start/end --> markers`);
  writeFileSync(file, next);
}
console.log(md.split("## Per subject")[0]);
