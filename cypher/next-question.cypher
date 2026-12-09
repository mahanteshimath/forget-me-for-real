// The finding that best splits the current top candidates (closest to half of their weight).
// Params: $top ([{id, w}] with weights summing to 1), $asked (HPO ids already answered)
UNWIND $top AS c
MATCH (d:Disease {id: c.id})-[h:HAS_PHENOTYPE]->(p:Phenotype)
WHERE NOT p.id IN $asked
WITH p, sum(c.w * coalesce(h.frequency, 0.5)) AS mass, collect(DISTINCT d.name) AS diseases
RETURN p.id AS id, p.name AS name, mass, diseases, p.ic AS ic
ORDER BY mass * (1 - mass) * p.ic DESC LIMIT 5
