// Copies that mix this subject's data with another subject's: deleting them would damage the other record.
// They need redaction and re-embedding, not deletion. Returns both directions of the path.
// Params: $subject
MATCH ours = (a:Subject {id: $subject})-[:HAS_RECORD]->()-[:DERIVED_INTO]->+(chunk)
MATCH theirs = (chunk)<-[:DERIVED_INTO]-+()<-[:HAS_RECORD]-(b:Subject)
WHERE b <> a
RETURN chunk.id AS id, chunk.title AS chunk, b.id AS otherId, b.title AS other,
       [x IN nodes(ours) | x.title] AS ourPath, [x IN reverse(nodes(theirs)) | x.title] AS theirPath
