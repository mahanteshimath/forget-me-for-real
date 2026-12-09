// Builds data/hpo.rl from the raw HPO files (run `npm run fetch-data` first).
import { readFileSync, rmSync, renameSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { Database } from "@relate/relate";

const OUT = "data/hpo.rl", TMP = "data/hpo.build.rl";
const raw = (f) => readFileSync(`data/raw/${f}`, "utf8");
const t0 = Date.now();
const log = (...a) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

// The client has no close(): import in a child process so its lock is gone before `relate clone` reads the file.
// The .rl file keeps the import's write-ahead log as dead space; the clone is compact (~60 MB -> ~7 MB).
if (!process.argv.includes("--import")) {
  execFileSync(process.execPath, [process.argv[1], "--import"], { stdio: "inherit" });
  rmSync(OUT, { force: true });
  try {
    execFileSync(process.env.RELATE_BIN ?? "relate", ["clone", TMP, OUT], { stdio: "inherit" });
    rmSync(TMP);
    log("compacted into", OUT);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    renameSync(TMP, OUT);
    log(`relate CLI not found: kept the uncompacted store at ${OUT} (install the CLI or set RELATE_BIN to compact it)`);
  }
  process.exit(0);
}

// --- HPO ontology -----------------------------------------------------------
const terms = new Map(); // id -> {id, name, def, synonyms, parents, alt}
for (const block of raw("hp.obo").split("\n[")) {
  if (!block.startsWith("Term]")) continue;
  const t = { synonyms: [], parents: [], alt: [] };
  for (const line of block.split("\n")) {
    const i = line.indexOf(": ");
    if (i < 0) continue;
    const k = line.slice(0, i), v = line.slice(i + 2);
    if (k === "id") t.id = v;
    else if (k === "name") t.name = v;
    else if (k === "def") t.def = v.slice(1, v.lastIndexOf('"'));
    else if (k === "synonym") t.synonyms.push(v.slice(1, v.indexOf('"', 1)));
    else if (k === "is_a") t.parents.push(v.split(" ")[0]);
    else if (k === "alt_id") t.alt.push(v);
    else if (k === "is_obsolete" && v === "true") t.obsolete = true;
  }
  if (t.id?.startsWith("HP:") && !t.obsolete) terms.set(t.id, t);
}
const altToId = new Map();
for (const t of terms.values()) for (const a of t.alt) altToId.set(a, t.id);
const canon = (id) => (terms.has(id) ? id : altToId.get(id));

const ancCache = new Map();
function ancestors(id) {
  let s = ancCache.get(id);
  if (s) return s;
  s = new Set([id]);
  for (const p of terms.get(id).parents) if (terms.has(p)) for (const a of ancestors(p)) s.add(a);
  ancCache.set(id, s);
  return s;
}
log("terms", terms.size);

// --- Disease annotations ----------------------------------------------------
// HPO frequency terms -> midpoint of their published range.
const FREQ_TERMS = { "HP:0040280": 1, "HP:0040281": 0.9, "HP:0040282": 0.55, "HP:0040283": 0.17, "HP:0040284": 0.025, "HP:0040285": 0 };
function frequency(f) {
  if (!f) return null;
  if (f in FREQ_TERMS) return FREQ_TERMS[f];
  if (f.endsWith("%")) return parseFloat(f) / 100;
  const [a, b] = f.split("/").map(Number);
  return b ? a / b : null;
}

const diseases = new Map(); // id -> {id, name, source, pheno: Map(hpo->freq), not: Set, inheritance: Set}
for (const line of raw("phenotype.hpoa").split("\n")) {
  if (!line || line.startsWith("#") || line.startsWith("database_id")) continue;
  const [id, name, qualifier, hpo0, , , , freq, , , aspect] = line.split("\t");
  const hpo = canon(hpo0);
  if (!hpo) continue;
  let d = diseases.get(id);
  if (!d) diseases.set(id, (d = { id, name, source: id.split(":")[0], pheno: new Map(), not: new Set(), inheritance: new Set() }));
  if (aspect === "I") d.inheritance.add(terms.get(hpo).name);
  if (aspect !== "P") continue;
  if (qualifier === "NOT") { d.not.add(hpo); continue; }
  const f = frequency(freq);
  const prev = d.pheno.get(hpo);
  d.pheno.set(hpo, prev == null ? f : f == null ? prev : Math.max(prev, f));
}
for (const [id, d] of diseases) {
  // "Seen in 0 of N patients" means the disease does not show it: treat like a NOT annotation.
  for (const [h, f] of d.pheno) if (f === 0) (d.pheno.delete(h), d.not.add(h));
  if (!d.pheno.size) diseases.delete(id);
}

// Information content: IC(t) = -ln(share of diseases annotated with t or a descendant).
const count = new Map();
for (const d of diseases.values()) {
  const closure = new Set();
  for (const h of d.pheno.keys()) for (const a of ancestors(h)) closure.add(a);
  for (const a of closure) count.set(a, (count.get(a) ?? 0) + 1);
}
const N = diseases.size;
const ic = (id) => -Math.log((count.get(id) || 1) / N);
log("diseases", N, "annotations", [...diseases.values()].reduce((s, d) => s + d.pheno.size, 0));

// --- Genes --------------------------------------------------------------------
const genes = new Map(), geneLinks = [];
for (const line of raw("genes_to_disease.txt").split("\n").slice(1)) {
  const [gid, symbol, type, did] = line.split("\t");
  if (!gid || !diseases.has(did)) continue;
  genes.set(gid, { id: gid, symbol });
  geneLinks.push({ g: gid, d: did, type });
}
log("genes", genes.size, "gene links", geneLinks.length);

// --- Write the store --------------------------------------------------------
rmSync(TMP, { force: true });
const db = Database.open(TMP);
const conn = db.connect();
function batched(statement, rows, size = 5000) {
  for (let i = 0; i < rows.length; i += size) conn.query(statement, { rows: rows.slice(i, i + size) });
  log(statement.split("\n")[0].slice(0, 60).trim(), rows.length);
}

for (const s of [
  "CREATE CONSTRAINT phenotype_id IF NOT EXISTS FOR (p:Phenotype) REQUIRE p.id IS UNIQUE",
  "CREATE CONSTRAINT disease_id IF NOT EXISTS FOR (d:Disease) REQUIRE d.id IS UNIQUE",
  "CREATE CONSTRAINT gene_id IF NOT EXISTS FOR (g:Gene) REQUIRE g.id IS UNIQUE",
  "CREATE INDEX gene_symbol IF NOT EXISTS FOR (g:Gene) ON (g.symbol)",
]) conn.query(s);

batched(
  `UNWIND $rows AS r CREATE (:Phenotype {id: r.id, name: r.name, definition: r.def, synonyms: r.synonyms, alt_ids: r.alt, ic: r.ic, diseases: r.n})`,
  [...terms.values()].map((t) => ({ id: t.id, name: t.name, def: t.def ?? null, synonyms: t.synonyms, alt: t.alt, ic: ic(t.id), n: count.get(t.id) ?? 0 }))
);
batched(
  `UNWIND $rows AS r MATCH (c:Phenotype {id: r.c}), (p:Phenotype {id: r.p}) CREATE (c)-[:IS_A]->(p)`,
  [...terms.values()].flatMap((t) => t.parents.filter((p) => terms.has(p)).map((p) => ({ c: t.id, p })))
);
batched(
  `UNWIND $rows AS r CREATE (:Disease {id: r.id, name: r.name, source: r.source, inheritance: r.inh, phenotypes: r.n})`,
  [...diseases.values()].map((d) => ({ id: d.id, name: d.name, source: d.source, inh: [...d.inheritance], n: d.pheno.size }))
);
batched(
  `UNWIND $rows AS r MATCH (d:Disease {id: r.d}), (p:Phenotype {id: r.p}) CREATE (d)-[:HAS_PHENOTYPE {frequency: r.f}]->(p)`,
  [...diseases.values()].flatMap((d) => [...d.pheno].map(([p, f]) => ({ d: d.id, p, f })))
);
batched(
  `UNWIND $rows AS r MATCH (d:Disease {id: r.d}), (p:Phenotype {id: r.p}) CREATE (d)-[:EXCLUDES]->(p)`,
  [...diseases.values()].flatMap((d) => [...d.not].map((p) => ({ d: d.id, p })))
);
batched(`UNWIND $rows AS r CREATE (:Gene {id: r.id, symbol: r.symbol})`, [...genes.values()]);
batched(
  `UNWIND $rows AS r MATCH (g:Gene {id: r.g}), (d:Disease {id: r.d}) CREATE (g)-[:ASSOCIATED_WITH {type: r.type}]->(d)`,
  geneLinks
);
conn.query("CREATE FULLTEXT INDEX phenotype_text IF NOT EXISTS FOR (p:Phenotype) ON EACH [p.name, p.synonyms]");
db.checkpoint();

const c = conn.query("MATCH (n) RETURN labels(n)[0] AS label, count(*) AS n ORDER BY label").rows;
const r = conn.query("MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS n ORDER BY type").rows;
log("built", JSON.stringify(c), JSON.stringify(r));
