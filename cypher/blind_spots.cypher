// Services that read a store holding this subject's data, but no lineage edge says what they read.
// Params: $subject
MATCH (s:Subject {id: $subject})-[:HAS_RECORD]->()-[:DERIVED_INTO]->*(x)-[:STORED_IN]->(st:Store)-[:READ_BY]->(c:Consumer)
WHERE NOT EXISTS { (:Entity)-[:CONSUMED_BY]->(c) }
RETURN c.id AS id, c.title AS consumer, st.title AS store, count(DISTINCT x) AS objects
ORDER BY consumer, store
