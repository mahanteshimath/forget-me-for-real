import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { Database } from "@relate/relate";
import { strFromU8, unzipSync } from "fflate";
import { foldPaths, seed, statements } from "./shared.js";
import { requestEntity } from "./legal.js";

export const LINEAGE_STORE = resolve("data/forget-me-demo.rl");
export const SYNTHEA_ZIP = resolve("data/raw/synthea_sample_data_csv.zip");
const CYPHER_DIR = new URL("../cypher/", import.meta.url);
// Every named query lives in cypher/<name>.cypher, shared by the app, the CLI examples, the benchmark and MCP agents.
export const CYPHER = Object.fromEntries(
  readdirSync(CYPHER_DIR).filter((f) => f.endsWith(".cypher")).map((f) => [basename(f, ".cypher"), readFileSync(new URL(f, CYPHER_DIR), "utf8")])
);
// The committed demo store uses 12; the benchmark seeds bigger temp graphs to measure scaling.
export const SUBJECT_COUNT = Number(process.env.SUBJECTS) || 12;

// Patients in a Synthea zip before the demo's filter (alive, 3+ encounters, medications).
export const patientCount = (zipPath) =>
  strFromU8(unzipSync(readFileSync(zipPath), { filter: (f) => f.name === "patients.csv" })["patients.csv"]).trim().split(/\r?\n/).length - 1;

// Synthea quotes fields that contain commas; no embedded newlines in the sample data.
// `keep` limits which columns become properties, so a 150 MB observations.csv does not become millions of wide objects.
function parseCsv(text, keep) {
  const rows = [];
  let header, picked;
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const cells = [];
    let cell = "", quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quoted && c === '"' && line[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = !quoted;
      else if (c === "," && !quoted) { cells.push(cell); cell = ""; }
      else cell += c;
    }
    cells.push(cell);
    if (!header) {
      header = cells;
      picked = header.map((key, i) => [key, i]).filter(([key]) => !keep || keep.includes(key));
    } else rows.push(Object.fromEntries(picked.map(([key, i]) => [key, cells[i] ?? ""])));
  }
  return rows;
}

function groupBy(rows, key) {
  const map = new Map();
  for (const row of rows) (map.get(row[key]) ?? map.set(row[key], []).get(row[key])).push(row);
  return map;
}

const STORES = {
  "ehr-db": ["EHR clinical database", "EHR", "Restrict chart; check medical-record retention rules", "review", "System of record for encounters and problem lists."],
  "note-archive": ["Clinical note archive (S3)", "Clinical documentation", "Purge archived note objects and versions", "purge", "Object storage for generated visit notes."],
  "vector-index": ["RAG vector index (OpenSearch)", "Vector index", "Purge vectors and index metadata", "purge", "Embeddings of visit notes used for retrieval."],
  "training-dataset": ["Risk-model training set", "Model training", "Remove eligible rows; assess retraining", "purge", "Curated features; model weights are outside this graph."],
  "pharmacy-db": ["Pharmacy system", "Pharmacy", "Verify prescription-record retention", "purge", "Dispensing and prescription history."],
  "outreach-crm": ["Care-outreach CRM", "Patient engagement", "Delete contact and reminder profile", "purge", "Reminder and campaign profiles."],
  "claims-db": ["Claims & billing system", "Revenue cycle", "Check billing retention obligations", "purge", "Submitted claims and remittances."],
  "warehouse": ["Analytics warehouse", "Analytics", "Delete or de-identify mart rows", "purge", "Claims mart and derived tables."],
  "lis": ["Lab information system", "Laboratory", "Verify lab-result retention", "purge", "Lab results and vital-sign observations."],
  "pacs": ["PACS imaging archive", "Radiology", "Verify imaging retention", "purge", "DICOM studies and series."],
};
// [title, system, action, description, stores it reads (READ_BY)]
const CONSUMERS = {
  "clinical-copilot": ["Clinical copilot (RAG)", "Clinician assistant", "Verify retrieval no longer returns the notes", "Answers clinician questions from indexed notes.", ["vector-index"]],
  "readmission-model": ["Readmission risk model", "Model training", "Review model-remediation policy", "Trained on the risk-model dataset.", ["training-dataset"]],
  "refill-campaigns": ["Refill reminder campaigns", "Patient engagement", "Cancel scheduled messages", "Sends reminders from outreach profiles.", ["outreach-crm"]],
  "population-dashboard": ["Population health dashboard", "Analytics", "Verify cached aggregates", "Reads claims-mart tables.", ["warehouse"]],
  // Blind spots: these read a store, but no lineage edge says which objects they use.
  "support-chatbot": ["Patient support chatbot", "Patient engagement", "Map what it retrieves, then verify", "Reads the RAG index; no lineage maps which documents it returns.", ["vector-index"]],
  "ds-notebooks": ["Data-science notebooks", "Analytics", "Inventory extracts and cached copies", "Ad-hoc reads of the warehouse and training set; extracts are not tracked.", ["warehouse", "training-dataset"]],
};
// Retention rules are graph nodes so the reason a record must be kept is a path, not a hard-coded flag.
const RULES = {
  "ret-medical-record": ["Hospital medical-record retention", "M.G.L. c.111 §70 (Massachusetts)", 20, "Hospital records kept 20 years after discharge or final treatment."],
  "ret-billing": ["Billing & audit retention", "Example organizational policy", 7, "Claims kept 7 years for audit and payer disputes (illustrative policy, not legal advice)."],
};

// Builds lineage from real Synthea sample rows; derived AI artifacts and stores are modeled on a typical health system.
export function syntheaLineage(zipPath = SYNTHEA_ZIP, count = SUBJECT_COUNT, { plant = "featured" } = {}) {
  if (!existsSync(zipPath)) throw new Error("Synthea data is missing; run `npm run fetch-data` first.");
  const needed = { patients: null, encounters: ["PATIENT", "START", "ORGANIZATION", "ENCOUNTERCLASS", "DESCRIPTION", "REASONDESCRIPTION", "PAYER", "TOTAL_CLAIM_COST"],
    conditions: ["PATIENT", "STOP", "DESCRIPTION"], medications: ["PATIENT", "START", "STOP", "DESCRIPTION"],
    imaging_studies: ["PATIENT", "Id", "MODALITY_DESCRIPTION", "DATE"], observations: ["PATIENT", "DATE"], claims: ["PATIENTID", "SERVICEDATE"], payers: ["Id", "NAME"] };
  // Only the tables used below are unzipped: a 1,000-patient run has 440 MB of claims_transactions it never reads.
  const wanted = new Set(Object.keys(needed).map((n) => `${n}.csv`));
  const files = unzipSync(readFileSync(zipPath), { filter: (f) => wanted.has(f.name) });
  const table = (name) => parseCsv(strFromU8(files[`${name}.csv`]), needed[name]);
  const patients = table("patients");
  const encounters = groupBy(table("encounters"), "PATIENT");
  const conditions = groupBy(table("conditions"), "PATIENT");
  const medications = groupBy(table("medications"), "PATIENT");
  const imaging = groupBy(table("imaging_studies"), "PATIENT");
  const observations = groupBy(table("observations"), "PATIENT");
  const claims = groupBy(table("claims"), "PATIENTID");
  const payers = new Map(table("payers").map((p) => [p.Id, p.NAME]));

  const clean = (name) => name.replace(/\d+/g, "");
  const chosen = patients
    .filter((p) => !p.DEATHDATE && (encounters.get(p.Id)?.length ?? 0) >= 3 && medications.has(p.Id))
    .sort((a, b) => encounters.get(b.Id).length - encounters.get(a.Id).length || a.Id.localeCompare(b.Id))
    .slice(0, count);

  const entities = [];
  const relations = [];
  const add = (id, kind, title, system, actionCode, action, description, extra = {}) =>
    entities.push({ id, kind, title, system, actionCode, action, description, ...extra });
  const link = (from, to, type) => relations.push([from, to, type]);
  const year = (date) => date.slice(0, 4);
  const day = (date) => date.slice(0, 10);
  const latestYear = (rows, key) => Math.max(...rows.map((r) => Number(year(r[key]))));

  for (const [id, [title, system, action, actionCode, description]] of Object.entries(STORES)) add(id, "store", title, system, actionCode, action, description);
  for (const [id, [title, system, action, description, reads]] of Object.entries(CONSUMERS)) {
    add(id, "consumer", title, system, "verify", action, description);
    for (const store of reads) link(store, id, "READ_BY");
  }
  for (const [id, [title, law, years, description]] of Object.entries(RULES)) {
    entities.push({ id, kind: "rule", title, system: "Retention policy", law, years, description });
  }

  // Notes from the same organization are batched into one retrieval chunk, so one chunk can hold two patients' text.
  const notedByOrg = new Map();
  const sharedChunks = new Map();
  const people = new Map();

  for (const p of chosen) {
    const s = p.Id.slice(0, 8);
    const subject = `subject-${s}`;
    const enc = encounters.get(p.Id).sort((a, b) => b.START.localeCompare(a.START));
    const active = (conditions.get(p.Id) ?? []).filter((c) => !c.STOP && c.DESCRIPTION.endsWith("(disorder)"));
    const meds = medications.get(p.Id) ?? [];
    const pClaims = claims.get(p.Id) ?? [];
    const billed = enc.reduce((sum, e) => sum + Number(e.TOTAL_CLAIM_COST || 0), 0);
    const payer = payers.get(enc[0].PAYER) ?? "Unknown payer";
    const name = `${clean(p.FIRST)} ${clean(p.LAST)}`;
    const age = new Date().getFullYear() - Number(year(p.BIRTHDATE));
    const conditionNames = active.map((c) => c.DESCRIPTION.replace(/\s*\(disorder\)$/, ""));
    // What a stray copy would mention: suspected_copies.cypher searches for these.
    const identifiers = [clean(p.FIRST), clean(p.LAST), p.BIRTHDATE, p.CITY, ...conditionNames.slice(0, 3)];
    people.set(s, { name, first: clean(p.FIRST), last: clean(p.LAST), birth: p.BIRTHDATE, city: p.CITY, conditions: conditionNames, claims: pClaims.length });

    add(subject, "subject", name, "Patient privacy request", "request", "Erasure / restriction request",
      `${age}-year-old ${p.GENDER === "M" ? "male" : "female"} patient in ${p.CITY}, MA. Synthea synthetic record ${p.Id}.`,
      { identifiers, text: `${name}. Born ${p.BIRTHDATE}. ${p.CITY}, MA. ${conditionNames.slice(0, 3).join(", ")}.` });

    const record = (id, title, system, action, description, lastYear, rule) => {
      add(id, "record", title, system, "erase", action, description, { lastYear });
      link(subject, id, "HAS_RECORD");
      if (rule) link(id, rule, "GOVERNED_BY");
    };

    record(`ehr-${s}`, "EHR chart", "EHR", "Erase chart, or restrict while retention applies",
      `${enc.length} encounters ${year(enc.at(-1).START)}–${year(enc[0].START)}; latest: ${enc[0].DESCRIPTION}.`, latestYear(enc, "START"), "ret-medical-record");
    link(`ehr-${s}`, "ehr-db", "STORED_IN");

    enc.slice(0, 3).forEach((e, i) => {
      const note = `note-${s}-${i + 1}`;
      const emb = `emb-${s}-${i + 1}`;
      add(note, "derived", `Visit note ${day(e.START)}`, "Clinical documentation", "erase", "Purge generated note",
        `${e.ENCOUNTERCLASS} visit: ${e.DESCRIPTION}${e.REASONDESCRIPTION ? ` for ${e.REASONDESCRIPTION}` : ""}.`);
      add(emb, "embedding", `Note embedding ${i + 1}`, "Vector index", "erase", "Delete vector", `Embedding of the ${day(e.START)} visit note.`);
      link(`ehr-${s}`, note, "DERIVED_INTO");
      link(note, "note-archive", "STORED_IN");
      link(note, emb, "DERIVED_INTO");
      link(emb, "vector-index", "STORED_IN");
      link(emb, "clinical-copilot", "CONSUMED_BY");
      const notes = notedByOrg.get(e.ORGANIZATION) ?? notedByOrg.set(e.ORGANIZATION, new Map()).get(e.ORGANIZATION);
      if (!notes.has(s)) notes.set(s, { note, date: day(e.START), subject: name });
    });

    if (active.length) {
      record(`problems-${s}`, `Problem list (${active.length} active)`, "EHR", "Erase problem-list entries, or restrict while retention applies",
        active.slice(0, 4).map((c) => c.DESCRIPTION).join("; ") + (active.length > 4 ? "; …" : ""), latestYear(enc, "START"), "ret-medical-record");
      add(`train-${s}`, "derived", "Risk-model training row", "Model training", "review", "Review dataset and model policy",
        `Features derived from ${active.length} active conditions; check whether retraining is required.`);
      link(`problems-${s}`, "ehr-db", "STORED_IN");
      link(`problems-${s}`, `train-${s}`, "DERIVED_INTO");
      link(`train-${s}`, "training-dataset", "STORED_IN");
      link(`train-${s}`, "readmission-model", "CONSUMED_BY");
    }

    const current = meds.filter((m) => !m.STOP);
    record(`rx-${s}`, `Medication history (${meds.length})`, "Pharmacy", "Delete prescription history",
      `${current.length} current; e.g. ${(current[0] ?? meds[0]).DESCRIPTION}.`, latestYear(meds, "START"));
    add(`reminder-${s}`, "derived", "Refill reminder profile", "Patient engagement", "erase", "Delete reminder profile",
      `Generated from ${current.length || meds.length} prescriptions for outreach.`);
    link(`rx-${s}`, "pharmacy-db", "STORED_IN");
    link(`rx-${s}`, `reminder-${s}`, "DERIVED_INTO");
    link(`reminder-${s}`, "outreach-crm", "STORED_IN");
    link(`reminder-${s}`, "refill-campaigns", "CONSUMED_BY");

    if (pClaims.length) {
      const payerStore = `payer-${enc[0].PAYER.slice(0, 8)}`;
      if (!entities.some((n) => n.id === payerStore)) {
        add(payerStore, "store", `Payer: ${payer}`, "Third party", "purge", "Send deletion request to payer", "External copy outside the organization's control.");
      }
      record(`claims-${s}`, `Claims (${pClaims.length})`, "Revenue cycle", "Erase claims, or restrict while retention applies",
        `$${Math.round(billed).toLocaleString("en-US")} billed; latest payer ${payer}.`, latestYear(pClaims, "SERVICEDATE"), "ret-billing");
      add(`mart-${s}`, "derived", "Claims-mart rows", "Analytics", "erase", "Delete or de-identify rows", `Aggregated from ${pClaims.length} claims.`);
      link(`claims-${s}`, "claims-db", "STORED_IN");
      link(`claims-${s}`, payerStore, "STORED_IN");
      link(`claims-${s}`, `mart-${s}`, "DERIVED_INTO");
      link(`mart-${s}`, "warehouse", "STORED_IN");
      link(`mart-${s}`, "population-dashboard", "CONSUMED_BY");
    }

    const obs = observations.get(p.Id) ?? [];
    if (obs.length) {
      record(`labs-${s}`, `Labs & vitals (${obs.length})`, "Laboratory", "Erase lab results, or restrict while retention applies",
        `Observations ${year(obs[0].DATE)}–${year(obs.at(-1).DATE)}.`, latestYear(obs, "DATE"), "ret-medical-record");
      link(`labs-${s}`, "lis", "STORED_IN");
    }

    const studies = imaging.get(p.Id) ?? [];
    if (studies.length) {
      const modalities = [...new Set(studies.map((x) => x.MODALITY_DESCRIPTION))].join(", ");
      record(`imaging-${s}`, `Imaging (${new Set(studies.map((x) => x.Id)).size} studies)`, "Radiology", "Erase imaging, or restrict while retention applies",
        modalities, latestYear(studies, "DATE"), "ret-medical-record");
      link(`imaging-${s}`, "pacs", "STORED_IN");
    }
  }

  for (const notes of notedByOrg.values()) {
    if (notes.size < 2) continue;
    const members = [...notes.entries()].sort(([a], [b]) => a.localeCompare(b));
    const id = `chunk-${members.map(([s]) => s).join("-")}`;
    // Two organisations can batch the same pair of patients; keep one chunk node and link both sets of notes.
    if (!sharedChunks.has(id)) add(id, "embedding", "Shared retrieval chunk", "Vector index", "redact", "Redact this patient's text, then re-embed for the others",
      `Batched from visit notes at one organization: ${members.map(([, m]) => `${m.subject} (${m.date})`).join(", ")}.`, { shared: true });
    for (const [, m] of members) link(m.note, id, "DERIVED_INTO");
    link(id, "vector-index", "STORED_IN");
    link(id, "clinical-copilot", "CONSUMED_BY");
    sharedChunks.set(id, members.map(([s]) => s));
  }
  // The app opens on the first subject that shares a chunk, the most instructive case.
  const featured = [...sharedChunks.values()][0]?.[0] ?? chosen[0].Id.slice(0, 8);
  entities.find((n) => n.id === `subject-${featured}`).featured = true;

  // Planted, synthetic "unmodeled copies" of the featured subject: they mention the person but have no lineage edge,
  // so trace and record-only deletion cannot reach them. `planted` is read only by the benchmark to score recall.
  // plant: "all" (the large-population precision test only) plants the same five for every subject, tagged with `owner`.
  const orphansOf = (f, suffix) => {
    const [c1 = "a chronic condition", c2 = c1] = f.conditions;
    return [
      [`orphan-notebook-csv${suffix}`, "Notebook export: cohort_extract.csv", "warehouse", "Data-science notebooks",
        `Ad-hoc CSV saved from a notebook: ${f.first} ${f.last}, born ${f.birth}, ${f.city}; flags ${c1}.`],
      [`orphan-analytics-extract${suffix}`, "Analytics extract: high_utilisers_q3", "warehouse", "Analytics",
        `${f.last}, ${f.first} | DOB ${f.birth} | ${f.claims} claims | ${c2}.`],
      [`orphan-chat-transcript${suffix}`, "Cached chatbot transcript", "vector-index", "Patient engagement",
        `Support chat cache: "Hi, this is ${f.first} ${f.last} from ${f.city}, can I get my refill moved?"`],
      [`orphan-crm-note${suffix}`, "CRM free-text note", "outreach-crm", "Patient engagement",
        `Called ${f.first} ${f.last} in ${f.city} about a missed refill; mentioned ${c1}.`],
      [`orphan-support-ticket${suffix}`, "Support ticket #4471", "outreach-crm", "Patient engagement",
        `Caller ${f.last}, date of birth ${f.birth}, asked to update the home address in ${f.city}.`],
    ];
  };
  for (const s of plant === "all" ? people.keys() : [featured]) {
    for (const [id, title, store, system, text] of orphansOf(people.get(s), s === featured ? "" : `-${s}`)) {
      add(id, "derived", title, system, "investigate", "Investigate and link or purge", "Found by content, not by lineage.",
        { text, planted: true, ...(plant === "all" ? { owner: `subject-${s}` } : {}) });
      link(id, store, "STORED_IN");
    }
  }

  // Pending erasure requests (synthetic) for three subjects, so an agent guard has something to deny.
  const requested = [featured, ...[...people.keys()].filter((s) => s !== featured).slice(0, 2)];
  for (const s of requested) {
    entities.push(requestEntity(s));
    link(`subject-${s}`, `request-${s}`, "REQUESTED");
  }
  return { entities, relations };
}

export function buildLineageDemo() {
  const data = syntheaLineage();
  mkdirSync(dirname(LINEAGE_STORE), { recursive: true });
  rmSync(LINEAGE_STORE, { force: true });
  const db = Database.open(LINEAGE_STORE);
  const conn = db.connect();
  seed((q, p) => conn.query(q, p), data);
  db.checkpoint();
  return conn;
}

export function connectLineage(path = LINEAGE_STORE, readOnly = true) {
  if (!existsSync(path)) throw new Error("Demo graph is missing; run `npm run build-demo` first.");
  return Database.open(path, { readOnly }).connect();
}

// The browser rebuilds this snapshot inside Relate WASM, so it is read straight from the committed store.
export function exportGraph(conn) {
  const entities = conn.query("MATCH (n:Entity) RETURN n {.*, embedding: null} AS n ORDER BY n.id").rows.map(({ n: { embedding, ...n } }) => n);
  const relations = conn.query("MATCH (a:Entity)-[r]->(b:Entity) RETURN a.id AS a, b.id AS b, type(r) AS t ORDER BY t, a, b").rows.map((r) => [r.a, r.b, r.t]);
  return { store: "data/forget-me-demo.rl", nodes: entities.length, relationships: relations.length, entities, relations };
}

// Runs a cypher/<name>.cypher file; multi-statement files run in order and return the last result.
export function run(conn, name, params = {}) {
  let result;
  for (const statement of statements(CYPHER[name])) result = conn.query(statement, params);
  return result;
}

export function getLineage(conn, subjectId) {
  const result = run(conn, "trace", { subject: subjectId });
  return foldPaths(result.rows, result.consume().elapsedMs);
}

export function getSubjects(conn) {
  return run(conn, "subjects").rows;
}
