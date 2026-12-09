// Ontology-aware differential diagnosis.
// For each patient finding q, walk up IS_A to every ancestor t (the shared, more general findings),
// then back down to every annotated term a, and credit each disease with its best shared ancestor:
//  - consistent match (t = a: disease annotated with q or an ancestor; t = q: with a subtype) -> IC(t)
//  - siblings that only share an ancestor (lens dislocation vs cataract) -> $beta * IC(t)
//  - weighted by how often the disease shows the finding ($fw = 0 ignores frequency)
// Walking down from very general terms is expensive and uninformative, so only ancestors with
// IC >= $minIc are expanded downwards; direct annotations on any ancestor always count.
// qSide: how well the disease explains the patient; dSide: how much of the disease the patient shows.
// conflict: the disease is known NOT to show one of the patient's findings or an ancestor (EXCLUDES).
// penalty: findings the patient does NOT have ($absent), weighted by how often the disease shows them.
// Params: $q (present HPO ids), $absent (absent HPO ids), $minIc, $beta, $fw, $wD, $cw,
//         $sources (["OMIM","ORPHA","DECIPHER"]), $pool (candidates kept before penalties), $limit
CALL {
  UNWIND $q AS qid
  MATCH (:Phenotype {id: qid})-[:IS_A*0..]->(:Phenotype)<-[:EXCLUDES]-(x:Disease)
  RETURN collect(DISTINCT x.id) AS conflicted
}
CALL {
  UNWIND $q AS qid
  MATCH (:Phenotype {id: qid})-[:IS_A*0..]->(t:Phenotype)
  WITH DISTINCT qid, t
  CALL (t) {
    WITH t WHERE t.ic >= $minIc
    MATCH (t)<-[:IS_A*1..]-(a:Phenotype)
    RETURN a
    UNION
    RETURN t AS a
  }
  WITH qid, a, max(t.ic * CASE WHEN t = a OR t.id = qid THEN 1.0 ELSE $beta END) AS best
  MATCH (a)<-[h:HAS_PHENOTYPE]-(d:Disease) WHERE d.source IN $sources
  WITH d, a, 1.0 - $fw * (1.0 - coalesce(h.frequency, 1.0)) AS w, max(best) AS aBest, collect([qid, best]) AS qs
  WITH d, sum(aBest * w) AS dSum, collect([w, qs]) AS wqs
  UNWIND wqs AS x
  UNWIND x[1] AS p
  WITH d, dSum, p[0] AS qid, max(p[1] * x[0]) AS qb
  WITH d, dSum / d.phenotypes AS dSide, sum(qb) / size($q) AS qSide, collect([qid, qb]) AS found
  WITH d, dSide, qSide, [qid IN $q | coalesce(head([f IN found WHERE f[0] = qid | f[1]]), 0.0)] AS qBest
  WITH d, dSide, qSide, qBest, qSide + $wD * dSide AS score
  RETURN d, dSide, qSide, qBest, score ORDER BY score DESC LIMIT $pool
}
WITH d, dSide, qSide, qBest, score, d.id IN conflicted AS conflict
OPTIONAL CALL (d) {
  UNWIND $absent AS x
  MATCH (d)-[h:HAS_PHENOTYPE]->(:Phenotype)-[:IS_A*0..]->(xp:Phenotype {id: x})
  WITH xp, max(coalesce(h.frequency, 0.5)) AS f
  RETURN sum(f * xp.ic) AS penalty
}
WITH d, dSide, qBest, qSide, conflict, coalesce(penalty, 0.0) / size($q) AS penalty, score
RETURN d.id AS id, d.name AS name, d.source AS source, d.inheritance AS inheritance,
       score - CASE WHEN conflict THEN $cw ELSE 0.0 END - 0.5 * penalty AS score, qSide, dSide, conflict, penalty, qBest
ORDER BY score DESC, id LIMIT $limit
