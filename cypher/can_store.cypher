// Agent guard: may an AI agent write this subject's data into this store? Deny while an erasure request is pending,
// or when the store is not in the lineage graph (an untracked copy is exactly what erasure later misses).
// Params: $subject, $store
MATCH (s:Subject {id: $subject})
OPTIONAL MATCH (t:Store {id: $store})
OPTIONAL MATCH p = (s)-[:REQUESTED]->(r:ErasureRequest {status: 'pending'})
WITH s, t, r, p
RETURN s.id AS subject, s.title AS name, $store AS store, t.title AS storeTitle,
       CASE WHEN r IS NOT NULL OR t IS NULL THEN 'deny' ELSE 'allow' END AS decision,
       CASE
         WHEN r IS NOT NULL THEN 'Pending erasure request ' + r.id + ' (' + r.law + ', received ' + r.receivedOn + '): writing a new copy would create data the erasure must then chase.'
         WHEN t IS NULL THEN 'Store ' + $store + ' is not in the lineage graph, so a copy written there could not be traced or erased.'
         ELSE 'No pending erasure request; the new copy must still be recorded with a STORED_IN / DERIVED_INTO edge.'
       END AS reason,
       CASE WHEN p IS NULL THEN [] ELSE [x IN nodes(p) | x.id] END AS path
