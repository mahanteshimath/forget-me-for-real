// Trace modeled records, derivatives, stores, and consumers from a subject.
// Params: $subject (e.g. "subject-5023649c")
MATCH p = (s:Subject {id: $subject})-[:HAS_RECORD|DERIVED_INTO|STORED_IN|CONSUMED_BY*1..8]->(n)
RETURN [x IN nodes(p) | properties(x)] AS pathNodes,
       [r IN relationships(p) | {from: startNode(r).id, to: endNode(r).id, type: type(r)}] AS pathEdges
