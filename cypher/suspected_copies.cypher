// Suspected copies: objects that mention the subject but have NO lineage path from them, so trace and deletion_order miss them.
// Two signals, fused: BM25 full-text on the subject's identifiers (name, birth date, town, conditions) and
// vector similarity on a toy local embedding (hashed character trigrams, see lib/shared.js embed()).
// Gate: the last name plus at least one other identifier must appear in the text, so other patients who merely
// share a condition or a town are not flagged. Candidates are suspicions to investigate, never proof.
// Params: $subject
MATCH (s:Subject {id: $subject})
WITH s, reduce(q = '', t IN s.identifiers | q + CASE q WHEN '' THEN '' ELSE ' OR ' END + '"' + t + '"') AS words
CALL (s, words) {
  MATCH (n:Entity) SEARCH n IN (FULLTEXT INDEX entity_text FOR words LIMIT 50) SCORE AS score
  RETURN n, score, 'text' AS via
  UNION ALL
  MATCH (n:Entity) SEARCH n IN (VECTOR INDEX entity_embedding FOR s.embedding LIMIT 25) SCORE AS score
  RETURN n, score, 'vector' AS via
}
WITH s, n, max(CASE via WHEN 'text' THEN score END) AS textScore, max(CASE via WHEN 'vector' THEN score END) AS vectorScore
WHERE NOT (n:Subject OR n:Store OR n:Consumer OR n:RetentionRule OR n:ErasureRequest)
  AND NOT EXISTS { (s)-[:HAS_RECORD|DERIVED_INTO]->+(n) }
WITH s, n, textScore, vectorScore, [t IN s.identifiers WHERE toLower(n.text) CONTAINS toLower(t)] AS matched
WHERE s.identifiers[1] IN matched AND size(matched) >= 2
OPTIONAL MATCH (n)-[:STORED_IN]->(st:Store)
RETURN n.id AS id, n.title AS title, collect(st.id) AS storeIds, collect(st.title) AS stores,
       round(coalesce(textScore, 0), 2) AS textScore, round(coalesce(vectorScore, 0), 3) AS vectorScore, matched,
       'Mentions ' + reduce(x = '', t IN matched | x + CASE x WHEN '' THEN '' ELSE ', ' END + t) +
       ' but no HAS_RECORD/DERIVED_INTO path links it to this subject' AS reason
ORDER BY size(matched) DESC, textScore DESC
