// WRITES. Simulates the plan on a disposable copy (the browser's in-memory store, or a temp copy in the benchmark).
// Never run it against data/forget-me-demo.rl. Params: $subject
// 1. Shared chunks are kept for the other subjects and queued for redaction.
MATCH (s:Subject {id: $subject})-[:HAS_RECORD]->()-[:DERIVED_INTO]->+(d)
WHERE EXISTS { (d)<-[:DERIVED_INTO]-+()<-[:HAS_RECORD]-(o:Subject) WHERE o <> s }
SET d.status = 'redact and re-embed';
// 2. Copies fed only by this subject are deleted.
MATCH (s:Subject {id: $subject})-[:HAS_RECORD]->()-[:DERIVED_INTO]->+(d)
WHERE d.status IS NULL
WITH collect(DISTINCT d) AS copies
UNWIND copies AS d
DETACH DELETE d;
// 3. Records under an active retention rule are restricted.
MATCH (s:Subject {id: $subject})-[:HAS_RECORD]->(r)-[:GOVERNED_BY]->(rule:RetentionRule)
WHERE r.lastYear + rule.years >= date().year
SET r.status = 'restricted';
// 4. Every other source record is deleted.
MATCH (s:Subject {id: $subject})-[:HAS_RECORD]->(r)
WHERE r.status IS NULL
DETACH DELETE r
