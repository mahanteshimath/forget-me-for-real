// GDPR Art. 12(3): answer within one month of receipt, extendable by two further months for complex or numerous requests.
// The subject's erasure request with its due dates and the days left today. All columns are null when no request is on file.
// Params: $subject
MATCH (s:Subject {id: $subject})
OPTIONAL MATCH (s)-[:REQUESTED]->(r:ErasureRequest)
WITH s, r, date(r.receivedOn) AS received
RETURN s.id AS subject, s.title AS name, r.id AS id, r.status AS status, r.law AS law, r.receivedOn AS receivedOn,
       toString(received + duration({months: 1})) AS dueOn,
       duration.inDays(date(), received + duration({months: 1})).days AS daysLeft,
       toString(received + duration({months: 3})) AS extendedDueOn
