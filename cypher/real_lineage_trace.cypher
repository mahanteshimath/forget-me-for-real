// Real metadata: everything the lineage says reads one subject's source rows, nearest first.
// With the jaffle_shop and Marquez graphs the edges are the project's own depends_on / RunEvent inputs and outputs, not hand-modeled.
// Params: $subject (e.g. "subject-c1")
MATCH (s:Subject {id: $subject})-[:HAS_RECORD]->(src)
MATCH p = (src)-[:DERIVED_INTO|CONSUMED_BY]->+(m)
WITH m, min(length(p)) AS hops
RETURN m.id AS id, m.dbtNode AS node, m.title AS title, m.kind AS kind, m.materialized AS materialized,
       coalesce(m.personalColumns, []) AS personalColumns, hops
ORDER BY hops, title
