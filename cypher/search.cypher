// Symptom autocomplete: Relate full-text index (BM25) over phenotype names and synonyms.
// Params: $text, e.g. "seiz* AND fev*"
MATCH (p:Phenotype)
SEARCH p IN (FULLTEXT INDEX phenotype_text FOR $text LIMIT 25) SCORE AS score
WHERE p.diseases > 0
RETURN p.id AS id, p.name AS name, p.synonyms[0..3] AS synonyms, p.ic AS ic, score
ORDER BY score DESC, p.diseases DESC LIMIT 12
