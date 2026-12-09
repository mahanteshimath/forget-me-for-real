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
};
export const REL_TYPES = ["HAS_RECORD", "DERIVED_INTO", "STORED_IN", "CONSUMED_BY", "READ_BY", "GOVERNED_BY"];

export function seed(run, { entities, relations }) {
  run("CREATE CONSTRAINT lineage_entity_id IF NOT EXISTS FOR (n:Entity) REQUIRE n.id IS UNIQUE");
  for (const [kind, label] of Object.entries(LABELS)) {
    run(`CREATE INDEX ${label.toLowerCase()}_id IF NOT EXISTS FOR (n:${label}) ON (n.id)`);
    const rows = entities.filter((n) => n.kind === kind);
    if (rows.length) run(`UNWIND $rows AS row MERGE (n:Entity:${label} {id: row.id}) SET n += row`, { rows });
  }
  for (const type of REL_TYPES) {
    const rows = relations.filter(([, , t]) => t === type).map(([from, to]) => ({ from, to }));
    if (rows.length) run(`UNWIND $rows AS row MATCH (a:Entity {id: row.from}), (b:Entity {id: row.to}) MERGE (a)-[:${type}]->(b)`, { rows });
  }
  run("CREATE FULLTEXT INDEX entity_text IF NOT EXISTS FOR (n:Entity) ON EACH [n.title, n.description]");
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
