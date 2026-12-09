// Re-trace after an erasure: paths that still reach a store, split into erasable leftovers and restricted records.
// Params: $subject
MATCH p = (s:Subject {id: $subject}) (()-[:HAS_RECORD|DERIVED_INTO|STORED_IN]->()){1,8} (:Store)
WITH any(x IN nodes(p) WHERE x.status = 'restricted') AS restricted
RETURN count(CASE WHEN NOT restricted THEN 1 END) AS erasablePaths,
       count(CASE WHEN restricted THEN 1 END) AS restrictedPaths
