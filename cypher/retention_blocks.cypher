// Source records that a retention rule says must be kept: restrict processing instead of erasing.
// Params: $subject
MATCH (s:Subject {id: $subject})-[:HAS_RECORD]->(r)-[:GOVERNED_BY]->(rule:RetentionRule)
WITH s, r, rule, r.lastYear + rule.years AS keepUntil
WHERE keepUntil >= date().year
RETURN r.id AS id, r.title AS record, rule.title AS rule, rule.law AS law, rule.years AS years,
       r.lastYear AS lastActivity, keepUntil, [s.title, r.title, rule.title] AS path
ORDER BY keepUntil DESC, record
