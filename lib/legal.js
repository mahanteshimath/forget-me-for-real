// Legal framing shared by the graph builders and the app (pure JS, no Node imports, so the browser can load it).
// Not legal advice: it only reflects what the modeled lineage says.
export const REQUEST_LAW = "GDPR Art. 17 / DPDP Act 2023 s.12";
// Every synthetic request in the demo data was "received" on this date.
export const SYNTHETIC_RECEIVED_ON = "2026-12-01";

// Same field order everywhere so graph snapshots stay byte-stable.
export const requestEntity = (key) => ({
  id: `request-${key}`, kind: "request", title: "Erasure request (pending)", system: "Privacy office",
  status: "pending", law: REQUEST_LAW, receivedOn: SYNTHETIC_RECEIVED_ON,
  description: "Synthetic request: the subject asked for their personal data to be erased.",
});
