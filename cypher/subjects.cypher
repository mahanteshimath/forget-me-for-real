// Every subject in the store, for the request picker. The featured one has a shared chunk.
MATCH (s:Subject)
RETURN s.id AS id, s.title AS title, s.description AS description, coalesce(s.featured, false) AS featured
ORDER BY title
