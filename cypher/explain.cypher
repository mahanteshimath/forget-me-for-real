// The receipt: for each patient finding, the graph path to one disease through its best-credited
// shared ancestor. Anchored on the disease: walk up from each of its annotations and from the
// patient finding until they meet.
// Params: $q, $disease (e.g. "OMIM:154700"), $minIc, $beta, $fw
UNWIND $q AS qid
MATCH (qp:Phenotype {id: qid})
OPTIONAL CALL (qp) {
  MATCH (d:Disease {id: $disease})-[h:HAS_PHENOTYPE]->(a:Phenotype)
  MATCH down = (a)-[:IS_A*0..]->(t:Phenotype)
  WITH d, h, a, t, down WHERE t.ic >= $minIc OR t = a
  MATCH up = (qp)-[:IS_A*0..]->(t)
  WITH d, up, down, t, a, h,
       t.ic * CASE WHEN t = a OR t = qp THEN 1.0 ELSE $beta END * (1.0 - $fw * (1.0 - coalesce(h.frequency, 1.0))) AS credit
  RETURN d, up, down, t, a, h, credit ORDER BY credit DESC, length(up) + length(down) LIMIT 1
}
RETURN qid, qp.name AS query, t.name AS via, credit, a.name AS annotation, h.frequency AS frequency,
       t <> a AND t <> qp AS sibling,
       [n IN nodes(up) | {id: n.id, name: n.name}] AS up,
       [n IN reverse(nodes(down)) + [d] | {id: n.id, name: n.name}] AS down
