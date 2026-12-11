// Independent check: works out every subject's expected copies from the raw inputs alone (Synthea CSV zip, dbt manifest
// + seed CSVs, Marquez RunEvents), with no Relate, no Cypher and no lib/ code, then compares them with what
// cypher/trace.cypher returns (run in a child process by scripts/trace-ids.mjs). Exits 1 on any mismatch.
// Rules are re-derived from README.md / AGENTS.md; where those are silent, the interpretation is written next to the rule.
// Usage: node scripts/independent-check.mjs [--json]
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { strFromU8, unzipSync } from "fflate";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// RFC 4180-ish: quoted fields may hold commas and doubled quotes; Synthea has no embedded newlines.
function csv(text) {
  const [head, ...lines] = text.split(/\r?\n/).filter(Boolean).map((line) =>
    [...line.matchAll(/(?:^|,)("(?:[^"]|"")*"|[^,]*)/g)].map(([, c]) => (c.startsWith('"') ? c.slice(1, -1).replaceAll('""', '"') : c)));
  return lines.map((cells) => Object.fromEntries(head.map((h, i) => [h, cells[i] ?? ""])));
}
const groupBy = (rows, f) => rows.reduce((m, r) => (m.get(f(r))?.push(r) ?? m.set(f(r), [r]), m), new Map()); // Map.groupBy needs Node 21
const byKey = (rows, key) => groupBy(rows, (r) => r[key]);
// Object ids in the real-lineage graphs replace each run of characters other than letters, digits and "_" with "-".
const slug = (s) => s.replace(/[^\w]+/g, "-");

// ---------- Hospital (Synthea) ----------
function hospital() {
  const zip = unzipSync(readFileSync(new URL("../data/raw/synthea_sample_data_csv.zip", import.meta.url)));
  const table = (name) => csv(strFromU8(zip[`${name}.csv`]));
  const encounters = byKey(table("encounters"), "PATIENT");
  const meds = byKey(table("medications"), "PATIENT");
  const conditions = byKey(table("conditions"), "PATIENT");
  const claims = byKey(table("claims"), "PATIENTID");
  const observations = byKey(table("observations"), "PATIENT");
  const imaging = byKey(table("imaging_studies"), "PATIENT");

  // README: "alive, 3+ encounters, medications", 12 patients. Interpretation: the 12 with the most encounters,
  // ties broken by Synthea Id (the README does not say which 12).
  const chosen = table("patients")
    .filter((p) => !p.DEATHDATE && (encounters.get(p.Id)?.length ?? 0) >= 3 && meds.has(p.Id))
    .map((p) => ({ p, enc: encounters.get(p.Id).toSorted((a, b) => b.START.localeCompare(a.START)) }))
    .sort((a, b) => b.enc.length - a.enc.length || a.p.Id.localeCompare(b.p.Id))
    .slice(0, 12);

  // Services that read a whole store (README "blind spots" and CLI example 4, AGENTS.md READ_BY).
  const READERS = { "vector-index": ["clinical-copilot", "support-chatbot"], "training-dataset": ["readmission-model", "ds-notebooks"],
    "outreach-crm": ["refill-campaigns"], warehouse: ["population-dashboard", "ds-notebooks"] };
  const expected = {};
  const notesAt = new Map(); // organization -> subject keys with a visit note from there
  for (const { p, enc } of chosen) {
    const s = p.Id.slice(0, 8);
    const out = new Map(); // key -> kind
    const put = (kind, id, ...stores) => {
      out.set(id, kind);
      for (const st of stores) { out.set(st, "store"); for (const r of READERS[st] ?? []) out.set(r, "consumer"); }
    };
    put("record", `ehr-${s}`, "ehr-db");
    // Visit notes for the 3 most recent encounters, each embedded into the RAG index the clinical copilot uses.
    enc.slice(0, 3).forEach((e, i) => {
      put("derived", `note-${s}-${i + 1}`, "note-archive");
      put("embedding", `emb-${s}-${i + 1}`, "vector-index");
      out.set("clinical-copilot", "consumer");
      notesAt.set(e.ORGANIZATION, (notesAt.get(e.ORGANIZATION) ?? new Set()).add(s));
    });
    // Interpretation of "active conditions": no STOP date and a SNOMED "(disorder)" tag; Synthea also lists findings and
    // situations (e.g. "Medication review due (situation)") in conditions.csv, which are not problem-list entries.
    if ((conditions.get(p.Id) ?? []).some((c) => !c.STOP && c.DESCRIPTION.endsWith("(disorder)"))) {
      put("record", `problems-${s}`, "ehr-db");
      put("derived", `train-${s}`, "training-dataset");
    }
    put("record", `rx-${s}`, "pharmacy-db");
    put("derived", `reminder-${s}`, "outreach-crm");
    if (claims.has(p.Id)) {
      // "Each subject has one modeled payer": interpreted as the payer on the most recent encounter, a third-party store.
      put("record", `claims-${s}`, "claims-db", `payer-${enc[0].PAYER.slice(0, 8)}`);
      put("derived", `mart-${s}`, "warehouse");
    }
    if (observations.has(p.Id)) put("record", `labs-${s}`, "lis");
    if (imaging.has(p.Id)) put("record", `imaging-${s}`, "pacs");
    expected[`subject-${s}`] = out;
  }
  // Notes from one organization are batched into one retrieval chunk; with 2+ subjects it is a shared chunk
  // (id: chunk-<subject keys, sorted>), reached by each of those subjects through their note.
  for (const subs of notesAt.values()) {
    if (subs.size < 2) continue;
    const id = `chunk-${[...subs].sort().join("-")}`;
    for (const s of subs) expected[`subject-${s}`].set(id, "embedding");
  }
  return expected;
}

// ---------- Real lineage: plain BFS over table-level edges from the tables that hold a subject's rows ----------
function downstream({ edges, homes, exposures, storeOf }) {
  const out = new Map();
  const seen = new Set(homes);
  for (const id of seen) for (const [from, to] of edges) if (from === id) seen.add(to); // Set iteration visits additions
  for (const id of seen) {
    out.set(id, homes.includes(id) ? "record" : "derived");
    out.set(`wh-${slug(storeOf(id))}`, "store");
  }
  // A job or exposure that reads any dataset holding the subject's rows is a consumer of them.
  for (const x of exposures) if (x.reads.some((d) => seen.has(d))) out.set(`exposure-${slug(x.name)}`, "consumer");
  return out;
}

function jaffle() {
  const manifest = JSON.parse(read("data/samples/dbt/jaffle_shop/manifest.json"));
  const nodes = { ...manifest.sources, ...Object.fromEntries(Object.entries(manifest.nodes).filter(([, n]) => ["seed", "model", "snapshot"].includes(n.resource_type))) };
  const edges = Object.entries(nodes).flatMap(([id, n]) => (n.depends_on?.nodes ?? []).filter((p) => p in nodes).map((p) => [p, id]));
  const exposures = Object.values(manifest.exposures ?? {}).map((x) => ({ name: x.name, reads: x.depends_on?.nodes ?? [] }));
  const seedId = (name) => Object.keys(nodes).find((id) => nodes[id].resource_type === "seed" && nodes[id].name === name);
  const seedRows = (name) => csv(read(`data/samples/dbt/jaffle_shop/seeds/${name}.csv`));
  // README: a customer's rows are found through the seeds' own keys: orders.user_id -> customer, payments.order_id -> order.
  const orders = byKey(seedRows("raw_orders"), "user_id");
  const paidOrders = new Set(seedRows("raw_payments").map((r) => r.order_id));
  const expected = {};
  for (const c of seedRows("raw_customers")) {
    const mine = orders.get(c.id) ?? [];
    const homes = [seedId("raw_customers"), ...(mine.length ? [seedId("raw_orders")] : []), ...(mine.some((o) => paidOrders.has(o.id)) ? [seedId("raw_payments")] : [])];
    expected[`subject-c${c.id}`] = downstream({ edges, homes, exposures, storeOf: (id) => `${nodes[id].database}.${nodes[id].schema}` });
  }
  return expected;
}

function marquez() {
  const events = JSON.parse(read("data/samples/marquez/metadata.template.json"));
  // README: emitters send START and COMPLETE separately, so events are merged per run; only runs that completed count.
  const runs = [...groupBy(events, (e) => e.run.runId).values()].filter((es) => es.some((e) => (e.eventType ?? "COMPLETE") === "COMPLETE"));
  const key = (d) => `${d.namespace}:${d.name}`;
  const ns = new Map();
  const io = runs.map((es) => {
    const all = (side) => [...new Set(es.flatMap((e) => (e[side] ?? []).map((d) => (ns.set(key(d), d.namespace), key(d)))))];
    return { job: es[0].job.name, inputs: all("inputs"), outputs: all("outputs") };
  });
  const edges = io.flatMap((r) => r.inputs.flatMap((i) => r.outputs.map((o) => [i, o])));
  // A job that reads datasets but writes none (an emailer, a dashboard) is a consumer.
  const exposures = io.filter((r) => r.inputs.length && !r.outputs.length).map((r) => ({ name: r.job, reads: r.inputs }));
  // README: one synthetic customer whose row sits in public.customers.
  const homes = [...ns.keys()].filter((k) => k.endsWith(":public.customers"));
  if (homes.length !== 1) throw new Error(`expected one public.customers dataset, found ${homes.length}`);
  return { "subject-customer": downstream({ edges, homes, exposures, storeOf: (id) => ns.get(id) }) };
}

// ---------- Compare with the Cypher trace ----------
const traced = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("trace-ids.mjs", import.meta.url))], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }));
const PERSONAL = new Set(["record", "derived", "embedding"]);
const report = {};
for (const [name, expected] of Object.entries({ hospital: hospital(), jaffle: jaffle(), marquez: marquez() })) {
  const r = { subjects: 0, expected: 0, found: 0, matched: 0, personalExpected: 0, personalMatched: 0, mismatches: [] };
  for (const subject of new Set([...Object.keys(expected), ...Object.keys(traced[name])])) {
    const want = expected[subject] ?? new Map();
    const got = new Map(traced[name][subject] ?? []);
    if (!expected[subject]) r.mismatches.push(`${subject}: traced by the graph, not expected`);
    if (!traced[name][subject]) r.mismatches.push(`${subject}: expected, not a subject in the graph`);
    r.subjects++;
    r.expected += want.size;
    r.found += got.size;
    for (const [id, kind] of want) {
      if (PERSONAL.has(kind)) r.personalExpected++;
      if (got.has(id)) { r.matched++; if (PERSONAL.has(kind)) r.personalMatched++; } else r.mismatches.push(`${subject}: missing ${kind} ${id}`);
    }
    for (const [id, kind] of got) if (!want.has(id)) r.mismatches.push(`${subject}: unexpected ${kind} ${id}`);
  }
  report[name] = r;
}

if (process.argv.includes("--json")) console.log(JSON.stringify(report));
else {
  console.log("Independent check (no graph, no Cypher) vs cypher/trace.cypher");
  for (const [name, r] of Object.entries(report)) {
    console.log(`  ${name}: ${r.subjects} subjects, ${r.expected} objects expected, ${r.found} found by the graph, ${r.matched} match` +
      ` (records and copies ${r.personalMatched}/${r.personalExpected}), ${r.mismatches.length} mismatches`);
    for (const m of r.mismatches) console.log(`    MISMATCH ${m}`);
  }
}
if (Object.values(report).some((r) => r.mismatches.length)) process.exit(1);
