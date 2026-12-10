// Trace every modeled copy of a subject's data: records, derived copies, stores, and the services that read them.
// Params: $subject (e.g. "subject-43dbb5e5")
MATCH p = (s:Subject {id: $subject}) (()-[:HAS_RECORD|DERIVED_INTO|STORED_IN|CONSUMED_BY|READ_BY]->()){1,8} (n)
RETURN [x IN nodes(p) | x {.*, embedding: null}] AS pathNodes,
       [r IN relationships(p) | {from: startNode(r).id, to: endNode(r).id, type: type(r)}] AS pathEdges
