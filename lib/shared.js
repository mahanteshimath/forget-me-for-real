// Shared by Node (builds data/forget-me-demo.rl) and the browser (loads the same graph into Relate WASM).
// `run(cypher, params)` is the only engine call, so both runtimes seed with identical statements.
export const LABELS = {
  subject: "Subject",
  record: "Record",
  derived: "Derived",
  embedding: "Embedding",
  store: "Store",
  consumer: "Consumer",
  rule: "RetentionRule",
  request: "ErasureRequest",
};
export const REL_TYPES = ["HAS_RECORD", "DERIVED_INTO", "STORED_IN", "CONSUMED_BY", "READ_BY", "GOVERNED_BY", "REQUESTED"];

// Toy local embedding: hashed character trigrams (FNV-1a), fixed dimension, L2-normalised. No model, no network.
// It measures shared spelling, not meaning; it exists so the vector index has something deterministic to rank.
// ponytail: swap for a real embedding model when paraphrase recall matters; the index and query stay the same.
export const EMBED_DIM = 256;
export function embed(text) {
  const v = new Array(EMBED_DIM).fill(0);
  const s = ` ${String(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
  for (let i = 0; i + 3 <= s.length; i++) {
    let h = 2166136261;
    for (let j = i; j < i + 3; j++) h = Math.imul(h ^ s.charCodeAt(j), 16777619);
    v[(h >>> 0) % EMBED_DIM] += 1;
  }
  const norm = Math.sqrt(v.reduce((t, x) => t + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

// Relate caps one statement's parameters at 16 MB, so big graphs are written in batches.
const batches = (rows, size = 500) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size));

export function seed(run, { entities, relations }) {
  // `text` feeds the full-text and vector indexes; the embedding is recomputed from it, so snapshots never carry vectors.
  entities = entities.map(({ embedding, ...n }) => ({ ...n, text: n.text ?? `${n.title}. ${n.description ?? ""}` }));
  run("CREATE CONSTRAINT lineage_entity_id IF NOT EXISTS FOR (n:Entity) REQUIRE n.id IS UNIQUE");
  for (const [kind, label] of Object.entries(LABELS)) {
    run(`CREATE INDEX ${label.toLowerCase()}_id IF NOT EXISTS FOR (n:${label}) ON (n.id)`);
    for (const rows of batches(entities.filter((n) => n.kind === kind))) run(`UNWIND $rows AS row MERGE (n:Entity:${label} {id: row.id}) SET n += row`, { rows });
  }
  for (const type of REL_TYPES) {
    const rows = relations.filter(([, , t]) => t === type).map(([from, to]) => ({ from, to }));
    for (const part of batches(rows, 2000)) run(`UNWIND $rows AS row MATCH (a:Entity {id: row.from}), (b:Entity {id: row.to}) MERGE (a)-[:${type}]->(b)`, { rows: part });
  }
  const vectors = entities.map((n) => ({ id: n.id, e: embed(n.text) }));
  for (const rows of batches(vectors, 250)) run(`UNWIND $rows AS row MATCH (n:Entity {id: row.id}) SET n.embedding = vector(row.e, ${EMBED_DIM}, FLOAT32)`, { rows });
  run("CREATE FULLTEXT INDEX entity_text IF NOT EXISTS FOR (n:Entity) ON EACH [n.text]");
  run(`CREATE VECTOR INDEX entity_embedding IF NOT EXISTS FOR (n:Entity) ON (n.embedding)
       OPTIONS {indexConfig: {\`vector.dimensions\`: ${EMBED_DIM}, \`vector.similarity_function\`: 'cosine'}}`);
}

// Statement files may hold several statements; each ends with ";" at a line end.
export const statements = (text) => text.split(/;\s*(?:\r?\n|$)/).map((s) => s.trim()).filter((s) => s && !/^(\/\/[^\n]*\s*)+$/.test(s));

// Folds trace.cypher rows into a de-duplicated graph, keeping the shortest path to each node as its "why".
export function foldPaths(rows, ms) {
  const nodes = new Map();
  const edges = new Map();
  const why = {};
  for (const row of rows) {
    for (const node of row.pathNodes) nodes.set(node.id, node);
    for (const edge of row.pathEdges) edges.set(`${edge.from}:${edge.type}:${edge.to}`, edge);
    const end = row.pathNodes.at(-1).id;
    if (!why[end] || why[end].length > row.pathNodes.length) why[end] = row.pathNodes.map((n) => n.title);
  }
  return { nodes: [...nodes.values()], edges: [...edges.values()], why, paths: rows.length, ms: Math.round(ms * 100) / 100 };
}
