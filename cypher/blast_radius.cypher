// Everything downstream of one object, across all subjects: what breaks or keeps a copy if it changes.
// Params: $node (e.g. "vector-index", "note-43dbb5e5-1")
MATCH (n:Entity {id: $node})-[:DERIVED_INTO|STORED_IN|CONSUMED_BY|READ_BY]->+(m)
RETURN DISTINCT m.id AS id, m.title AS title, m.kind AS kind
ORDER BY kind, title
