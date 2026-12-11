// Graph side of scripts/independent-check.mjs: runs cypher/trace.cypher for every subject on in-memory Relate stores
// and prints { dataset: { subjectId: [[key, kind], ...] } } as JSON. The committed store is opened read-only.
// Keys: node ids for the hospital; for the real datasets the dbt/OpenLineage dataset id (dbtNode) where a node has one.
import { Database } from "@relate/relate";
import { seed } from "../lib/shared.js";
import { connectLineage, exportGraph, getLineage } from "../lib/lineage.js";
import { jaffleGraph } from "../lib/dbt.js";
import { marquezGraph } from "../lib/openlineage.js";

function traceAll(graph) {
  const conn = Database.open(":memory:").connect();
  seed((q, p) => conn.query(q, p), graph);
  const out = {};
  for (const s of graph.entities.filter((e) => e.kind === "subject")) {
    out[s.id] = getLineage(conn, s.id).nodes.filter((n) => n.id !== s.id).map((n) => [n.dbtNode ?? n.id, n.kind]);
  }
  return out;
}

console.log(JSON.stringify({ hospital: traceAll(exportGraph(connectLineage())), jaffle: traceAll(jaffleGraph()), marquez: traceAll(marquezGraph()) }));
