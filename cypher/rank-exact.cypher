// Baseline without the ontology: only exact term matches count (used by the benchmark).
// Params: $q, $sources, $limit
UNWIND $q AS qid
MATCH (p:Phenotype {id: qid})<-[:HAS_PHENOTYPE]-(d:Disease) WHERE d.source IN $sources
WITH d, sum(p.ic) / size($q) AS score
RETURN d.id AS id, d.name AS name, score
ORDER BY score DESC, id LIMIT $limit
