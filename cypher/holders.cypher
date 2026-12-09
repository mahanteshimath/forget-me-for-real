// Reverse lookup: which subjects does this store still hold data for?
// Params: $store (e.g. "vector-index")
MATCH (s:Subject)-[:HAS_RECORD]->()-[:DERIVED_INTO]->*(x)-[:STORED_IN]->(:Store {id: $store})
RETURN s.id AS id, s.title AS subject, count(DISTINCT x) AS objects, collect(DISTINCT x.title)[0..3] AS examples
ORDER BY objects DESC, subject
