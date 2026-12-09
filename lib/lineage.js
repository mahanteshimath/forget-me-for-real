import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Database } from "@relate/relate";
import { strFromU8, unzipSync } from "fflate";

export const LINEAGE_STORE = resolve("data/forget-me-demo.rl");
export const LINEAGE_CYPHER = readFileSync(new URL("../cypher/lineage.cypher", import.meta.url), "utf8");
export const SYNTHEA_ZIP = resolve("data/raw/synthea_sample_data_csv.zip");
const SUBJECT_COUNT = 12;
const FEATURED_NAME = "Mahantesh Hiremath";

// Synthea quotes fields that contain commas; no embedded newlines in the sample data.
function parseCsv(text) {
  const [header, ...lines] = text.trim().split(/\r?\n/).map((line) => {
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
    return cells;
  });
  return lines.map((cells) => Object.fromEntries(header.map((key, i) => [key, cells[i] ?? ""])));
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
const CONSUMERS = {
  "clinical-copilot": ["Clinical copilot (RAG)", "Clinician assistant", "Verify retrieval no longer returns the notes", "Answers clinician questions from indexed notes."],
  "readmission-model": ["Readmission risk model", "Model training", "Review model-remediation policy", "Trained on the risk-model dataset."],
  "refill-campaigns": ["Refill reminder campaigns", "Patient engagement", "Cancel scheduled messages", "Sends reminders from outreach profiles."],
  "population-dashboard": ["Population health dashboard", "Analytics", "Verify cached aggregates", "Reads claims-mart tables."],
};

// Builds lineage from real Synthea sample rows; derived AI artifacts and stores are modeled on a typical health system.
export function syntheaLineage(zipPath = SYNTHEA_ZIP) {
  if (!existsSync(zipPath)) throw new Error("Synthea data is missing; run `npm run fetch-data` first.");
  const files = unzipSync(readFileSync(zipPath));
  const table = (name) => parseCsv(strFromU8(files[`${name}.csv`]));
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
    .slice(0, SUBJECT_COUNT);
  // The featured name replaces a male patient's name so the shown gender matches.
  const featured = chosen.find((p) => p.GENDER === "M") ?? chosen[0];

  const entities = [];
  const relations = [];
  const add = (id, kind, title, system, actionCode, action, description) => entities.push({ id, kind, title, system, actionCode, action, description });
  const link = (from, to, type) => relations.push([from, to, type]);
  const year = (date) => date.slice(0, 4);
  const day = (date) => date.slice(0, 10);

  for (const [id, [title, system, action, actionCode, description]] of Object.entries(STORES)) add(id, "store", title, system, actionCode, action, description);
  for (const [id, [title, system, action, description]] of Object.entries(CONSUMERS)) add(id, "consumer", title, system, "verify", action, description);

  for (const p of chosen) {
    const s = p.Id.slice(0, 8);
    const subject = `subject-${s}`;
    const enc = encounters.get(p.Id).sort((a, b) => b.START.localeCompare(a.START));
    const active = (conditions.get(p.Id) ?? []).filter((c) => !c.STOP && c.DESCRIPTION.endsWith("(disorder)"));
    const meds = medications.get(p.Id) ?? [];
    const pClaims = claims.get(p.Id) ?? [];
    const billed = enc.reduce((sum, e) => sum + Number(e.TOTAL_CLAIM_COST || 0), 0);
    const payer = payers.get(enc[0].PAYER) ?? "Unknown payer";
    const name = p === featured ? FEATURED_NAME : `${clean(p.FIRST)} ${clean(p.LAST)}`;
    const age = new Date().getFullYear() - Number(year(p.BIRTHDATE));

    add(subject, "subject", name, "Patient privacy request", "request", "Erasure / restriction request",
      `${age}-year-old ${p.GENDER === "M" ? "male" : "female"} patient in ${p.CITY}, MA. Synthea synthetic record ${p.Id}.`);

    add(`ehr-${s}`, "record", "EHR chart", "EHR", "review", "Medical-record retention review",
      `${enc.length} encounters ${year(enc.at(-1).START)}–${year(enc[0].START)}; latest: ${enc[0].DESCRIPTION}.`);
    link(subject, `ehr-${s}`, "HAS_RECORD");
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
    });

    if (active.length) {
      add(`problems-${s}`, "record", `Problem list (${active.length} active)`, "EHR", "erase", "Restrict problem-list entries",
        active.slice(0, 4).map((c) => c.DESCRIPTION).join("; ") + (active.length > 4 ? "; …" : ""));
      add(`train-${s}`, "derived", "Risk-model training row", "Model training", "review", "Review dataset and model policy",
        `Features derived from ${active.length} active conditions; check whether retraining is required.`);
      link(subject, `problems-${s}`, "HAS_RECORD");
      link(`problems-${s}`, "ehr-db", "STORED_IN");
      link(`problems-${s}`, `train-${s}`, "DERIVED_INTO");
      link(`train-${s}`, "training-dataset", "STORED_IN");
      link(`train-${s}`, "readmission-model", "CONSUMED_BY");
    }

    const current = meds.filter((m) => !m.STOP);
    add(`rx-${s}`, "record", `Medication history (${meds.length})`, "Pharmacy", "erase", "Delete or restrict prescription history",
      `${current.length} current; e.g. ${(current[0] ?? meds[0]).DESCRIPTION}.`);
    add(`reminder-${s}`, "derived", "Refill reminder profile", "Patient engagement", "erase", "Delete reminder profile",
      `Generated from ${current.length || meds.length} prescriptions for outreach.`);
    link(subject, `rx-${s}`, "HAS_RECORD");
    link(`rx-${s}`, "pharmacy-db", "STORED_IN");
    link(`rx-${s}`, `reminder-${s}`, "DERIVED_INTO");
    link(`reminder-${s}`, "outreach-crm", "STORED_IN");
    link(`reminder-${s}`, "refill-campaigns", "CONSUMED_BY");

    if (pClaims.length) {
      const payerStore = `payer-${enc[0].PAYER.slice(0, 8)}`;
      if (!entities.some((n) => n.id === payerStore)) {
        add(payerStore, "store", `Payer: ${payer}`, "Third party", "purge", "Send deletion request to payer", "External copy outside the organization's control.");
      }
      add(`claims-${s}`, "record", `Claims (${pClaims.length})`, "Revenue cycle", "erase", "Restrict claims after retention period",
        `$${Math.round(billed).toLocaleString("en-US")} billed; latest payer ${payer}.`);
      add(`mart-${s}`, "derived", "Claims-mart rows", "Analytics", "erase", "Delete or de-identify rows", `Aggregated from ${pClaims.length} claims.`);
      link(subject, `claims-${s}`, "HAS_RECORD");
      link(`claims-${s}`, "claims-db", "STORED_IN");
      link(`claims-${s}`, payerStore, "STORED_IN");
      link(`claims-${s}`, `mart-${s}`, "DERIVED_INTO");
      link(`mart-${s}`, "warehouse", "STORED_IN");
      link(`mart-${s}`, "population-dashboard", "CONSUMED_BY");
    }

    const obs = observations.get(p.Id) ?? [];
    if (obs.length) {
      add(`labs-${s}`, "record", `Labs & vitals (${obs.length})`, "Laboratory", "erase", "Restrict lab results",
        `Observations ${year(obs[0].DATE)}–${year(obs.at(-1).DATE)}.`);
      link(subject, `labs-${s}`, "HAS_RECORD");
      link(`labs-${s}`, "lis", "STORED_IN");
    }

    const studies = imaging.get(p.Id) ?? [];
    if (studies.length) {
      const modalities = [...new Set(studies.map((x) => x.MODALITY_DESCRIPTION))].join(", ");
      add(`imaging-${s}`, "record", `Imaging (${new Set(studies.map((x) => x.Id)).size} studies)`, "Radiology", "erase", "Restrict imaging studies", modalities);
      link(subject, `imaging-${s}`, "HAS_RECORD");
      link(`imaging-${s}`, "pacs", "STORED_IN");
    }
  }
  return { entities, relations };
}

function seed(conn, { entities, relations }) {
  conn.query("CREATE CONSTRAINT lineage_entity_id IF NOT EXISTS FOR (n:Entity) REQUIRE n.id IS UNIQUE");
  for (const [kind, rows] of groupBy(entities, "kind")) {
    const label = kind[0].toUpperCase() + kind.slice(1);
    conn.query(`UNWIND $rows AS row MERGE (n:Entity:${label} {id: row.id}) SET n += row`, { rows });
  }
  for (const type of ["HAS_RECORD", "DERIVED_INTO", "STORED_IN", "CONSUMED_BY"]) {
    const rows = relations.filter(([, , relation]) => relation === type).map(([from, to]) => ({ from, to }));
    conn.query(`UNWIND $rows AS row MATCH (a:Entity {id: row.from}), (b:Entity {id: row.to}) MERGE (a)-[:${type}]->(b)`, { rows });
  }
}

export function buildLineageDemo() {
  const data = syntheaLineage();
  mkdirSync(dirname(LINEAGE_STORE), { recursive: true });
  rmSync(LINEAGE_STORE, { force: true });
  const db = Database.open(LINEAGE_STORE);
  const conn = db.connect();
  seed(conn, data);
  db.checkpoint();
  return conn;
}

export function connectLineage() {
  if (!existsSync(LINEAGE_STORE)) throw new Error("Demo graph is missing; run `npm run build-demo` first.");
  return Database.open(LINEAGE_STORE, { readOnly: true }).connect();
}

export function getLineage(conn, subjectId) {
  const started = performance.now();
  const rows = conn.query(LINEAGE_CYPHER, { subject: subjectId }).rows;
  const ms = performance.now() - started;
  const nodes = new Map();
  const edges = new Map();
  for (const row of rows) {
    for (const node of row.pathNodes) nodes.set(node.id, node);
    for (const edge of row.pathEdges) edges.set(`${edge.from}:${edge.type}:${edge.to}`, edge);
  }
  return {
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    query: { paths: rows.length, ms: Math.round(ms * 100) / 100, store: "data/forget-me-demo.rl" },
  };
}

export function getSubjects(conn) {
  return conn.query("MATCH (s:Subject) RETURN properties(s) AS subject ORDER BY s.title").rows.map((row) => row.subject);
}
