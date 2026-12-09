// Full-text search (BM25) over every record and copy, then walk back to the subjects it belongs to.
// Params: $text (e.g. "diabetes", "prediab* AND visit")
MATCH (n:Entity) SEARCH n IN (FULLTEXT INDEX entity_text FOR $text LIMIT 50) SCORE AS score
MATCH (s:Subject)-[:HAS_RECORD|DERIVED_INTO]->+(n)
RETURN s.id AS subjectId, s.title AS subject, n.id AS id, n.title AS title, n.description AS description, score
ORDER BY score DESC, subject LIMIT 20
