// What else does this disease usually show that the patient has not reported?
// Params: $disease, $q
MATCH (d:Disease {id: $disease})-[h:HAS_PHENOTYPE]->(p:Phenotype)
WHERE NOT p.id IN $q AND coalesce(h.frequency, 0.5) >= 0.5
RETURN p.id AS id, p.name AS name, h.frequency AS frequency, p.ic AS ic
ORDER BY coalesce(h.frequency, 0.5) DESC, p.ic DESC LIMIT 8
