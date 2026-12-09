// A safe order of work: 1 stop the readers, 2 purge copies deepest-first, 3 erase or restrict sources, 4 verify each store.
// Params: $subject
MATCH p = (s:Subject {id: $subject}) (()-[:HAS_RECORD|DERIVED_INTO|STORED_IN|CONSUMED_BY|READ_BY]->()){1,8} (n)
WITH n, max(length(p)) AS depth
OPTIONAL MATCH (n)-[:GOVERNED_BY]->(rule:RetentionRule)
WITH n, depth, rule IS NOT NULL AND n.lastYear + rule.years >= date().year AS retained
RETURN n.id AS id, n.title AS title, n.kind AS kind, n.system AS system, depth,
       CASE n.kind WHEN 'consumer' THEN 1 WHEN 'record' THEN 3 WHEN 'store' THEN 4 ELSE 2 END AS phase,
       CASE WHEN retained THEN 'restrict' ELSE n.actionCode END AS actionCode,
       CASE WHEN retained THEN 'Restrict processing until the retention period ends' ELSE n.action END AS action
ORDER BY phase, depth DESC, title
