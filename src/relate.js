// Relate compiled to WebAssembly, running in this tab. The graph snapshot comes from data/forget-me-demo.rl
// (exported at build time) and every query is a cypher/*.cypher file, the same ones the Node build, CLI and MCP use.
import init, { RelateDb } from "@relate/relate-wasm";
import wasmUrl from "@relate/relate-wasm/relate_bg.wasm?url";
import { foldPaths, seed, statements } from "../lib/shared.js";

const files = import.meta.glob("../cypher/*.cypher", { query: "?raw", import: "default", eager: true });
export const CYPHER = Object.fromEntries(Object.entries(files).map(([path, text]) => [path.split("/").pop().replace(".cypher", ""), text.trim()]));

function exec(db, query, params) {
  const envelope = JSON.parse(db.execute(query, params ? JSON.stringify(params) : null));
  if (envelope.error) throw new Error(`Relate: ${envelope.error}`);
  return envelope;
}

const SNAPSHOT_URLS = { synthea: "/api/graph.json", jaffle: "/api/graph-jaffle.json" };

export async function openRelate(dataset = "synthea") {
  const started = performance.now();
  const [graph] = await Promise.all([
    fetch(SNAPSHOT_URLS[dataset]).then((r) => {
      if (!r.ok) throw new Error(`Could not load the graph snapshot (HTTP ${r.status}).`);
      return r.json();
    }),
    init({ module_or_path: wasmUrl }),
  ]);
  const db = new RelateDb();
  seed((q, p) => exec(db, q, p), graph);
  const [counts] = exec(db, "MATCH (n) WITH count(n) AS nodes MATCH ()-[r]->() RETURN nodes, count(r) AS relationships").rows;
  let inTx = false;

  // Runs every statement of a named query and returns the last result with measured time.
  const run = (name, params = {}) => {
    const t = performance.now();
    let envelope;
    for (const statement of statements(CYPHER[name])) envelope = exec(db, statement, params);
    return { rows: envelope.rows, ms: Math.round((performance.now() - t) * 100) / 100 };
  };

  return {
    store: graph.store,
    meta: graph.meta,
    counts,
    bootMs: Math.round(performance.now() - started),
    close: () => { if (inTx) db.rollback(); db.free(); },
    run,
    trace: (subject) => {
      const { rows, ms } = run("trace", { subject });
      return foldPaths(rows, ms);
    },
    profile: (name, params) => exec(db, `PROFILE ${statements(CYPHER[name]).at(-1)}`, params).plan,
    // Simulation runs in an open transaction; reset rolls it back so the snapshot is never changed.
    simulate: (subject) => {
      if (!inTx) { db.begin(); inTx = true; }
      run("simulate_erasure", { subject });
      return run("verify", { subject }).rows[0];
    },
    reset: () => {
      if (inTx) { db.rollback(); inTx = false; }
    },
  };
}
