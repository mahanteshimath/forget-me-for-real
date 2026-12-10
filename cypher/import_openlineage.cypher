// Writes OpenLineage RunEvents as lineage (one row per input x output pair; rows built by lib/openlineage.js).
// Unknown datasets become Derived/Embedding nodes; known ids are reused, so an event can extend a subject's trace.
// Never run this against data/forget-me-demo.rl: scripts/import-openlineage.mjs seeds a temp copy.
UNWIND $rows AS row
MERGE (st:Entity {id: row.store})
  ON CREATE SET st:Store, st.kind = 'store', st.title = row.store, st.system = row.store, st.description = 'Store first seen in OpenLineage'
MERGE (i:Entity {id: row.input})
  ON CREATE SET i:Derived, i.kind = 'derived', i.title = row.input, i.system = row.inputStore, i.actionCode = 'delete', i.action = 'Delete', i.description = 'Dataset first seen in OpenLineage'
MERGE (o:Entity {id: row.output})
  ON CREATE SET o.kind = row.kind, o.title = row.output, o.system = row.store, o.actionCode = 'delete', o.action = 'Delete', o.description = 'Output of ' + row.job + ' (OpenLineage run ' + row.runId + ')'
FOREACH (_ IN CASE WHEN o.kind = 'embedding' THEN [1] ELSE [] END | SET o:Embedding)
FOREACH (_ IN CASE WHEN o.kind = 'derived' THEN [1] ELSE [] END | SET o:Derived)
MERGE (i)-[d:DERIVED_INTO]->(o)
  SET d.job = row.job, d.runId = row.runId, d.source = 'openlineage'
MERGE (o)-[s:STORED_IN]->(st)
  SET s.source = 'openlineage'
RETURN row.input AS input, row.job AS job, row.output AS output, row.store AS store
