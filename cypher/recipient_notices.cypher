// GDPR Art. 19: the controller must tell each recipient the data was disclosed to about an erasure or restriction.
// Every third-party store holding this subject's data, with the path that proves the disclosure.
// Params: $subject
MATCH p = (s:Subject {id: $subject}) (()-[:HAS_RECORD|DERIVED_INTO]->()){1,8} (x)-[:STORED_IN]->(st:Store)
WHERE st.system = 'Third party'
RETURN st.id AS id, st.title AS recipient, x.id AS objectId, x.title AS object, [n IN nodes(p) | n.title] AS path
ORDER BY recipient, object
