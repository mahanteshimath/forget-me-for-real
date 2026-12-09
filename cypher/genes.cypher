// Gene panel: genes behind the top candidates, weighted by candidate score.
// Params: $top ([{id, w}])
UNWIND $top AS c
MATCH (g:Gene)-[r:ASSOCIATED_WITH]->(d:Disease {id: c.id})
RETURN g.symbol AS gene, g.id AS id, sum(c.w) AS weight, collect(DISTINCT d.name)[0..3] AS diseases
ORDER BY weight DESC, gene LIMIT 12
