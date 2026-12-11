// The one place that decides which columns count as personal data. Used for dbt manifests and OpenLineage schema facets.
// Signals, in order: a tag or meta flag the project set, the word PII in the column's description, then the column name.
// ponytail: name patterns are a heuristic (a restaurant's `address` is flagged too); upgrade to a classifier or the
// project's own tags when precision matters. Add or remove rules here and every number regenerates.
export const PERSONAL_TAGS = ["pii", "personal_data", "personal", "sensitive", "gdpr"];

export const PERSONAL_RULES = [
  { kind: "direct", why: "person name", test: /^(first|last|middle|full|given|family|sur)_?name$|^customer_name$|^driver_name$/ },
  // A bare `name` is personal only on a table about people.
  { kind: "direct", why: "person name", test: /^name$/, table: /customer|user|driver|patient|member|person|employee|contact|people/ },
  { kind: "direct", why: "contact detail", test: /(^|_)(e_?mail|phone|mobile|address|street|postcode|postal_code|zip)(_|$)/ },
  { kind: "direct", why: "government or birth identifier", test: /(^|_)(ssn|passport|national_id|dob|birth_?date|date_of_birth|license_plate)(_|$)/ },
  { kind: "linkable", why: "key that links rows to a person", test: /^(customer|user|member|patient|account|driver)_?id$/ },
];

// column: { name, description?, tags?, meta? }; table: the dataset's name. Returns { kind, why } or null.
export function personalData(column, table = "") {
  const flagged = Object.entries(column.meta ?? {}).filter(([, v]) => v === true || v === "true").map(([k]) => k);
  const tags = [...(column.tags ?? []), ...flagged].map((t) => String(t).toLowerCase());
  if (tags.some((t) => PERSONAL_TAGS.includes(t) || /pii/.test(t))) return { kind: "direct", why: "tagged personal data" };
  if (/\bPII\b/.test(column.description ?? "")) return { kind: "direct", why: "description says PII" };
  const name = String(column.name).toLowerCase();
  const rule = PERSONAL_RULES.find((r) => r.test.test(name) && (!r.table || r.table.test(String(table).toLowerCase())));
  return rule ? { kind: rule.kind, why: rule.why } : null;
}
