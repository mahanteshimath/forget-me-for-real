# Forget Me For Real — graph guide

`data/forget-me-demo.rl` is a generated Relate graph built from the public Synthea synthetic patient sample (`npm run fetch-data`, then `npm run build-demo`). The app and agent integrations must open it read-only when querying; `lib/lineage.js` seeds only this separate demo store. Do not write to `data/hpo.rl`, which belongs to the earlier ZebraTrail prototype.

## Graph model

| Pattern | Meaning |
| --- | --- |
| `(:Subject {id, title})` | Subject whose request is being traced |
| `(:Subject)-[:HAS_RECORD]->(:Record)` | A source record tied to the subject |
| `(:Record\|Derived\|Embedding)-[:DERIVED_INTO]->(:Derived\|Embedding)` | Data derived from an upstream object |
| `(:Entity)-[:STORED_IN]->(:Store)` | A data object held by a named system |
| `(:Entity)-[:CONSUMED_BY]->(:Consumer)` | A downstream service that uses the object |

All demo nodes carry a unique `id`, `kind`, `title`, `system`, `actionCode`, and proposed `action`. Subject-specific IDs use the first 8 characters of the Synthea patient id (e.g. `subject-5023649c`, `ehr-5023649c`, `emb-5023649c-1`); stores and consumers are shared (e.g. `vector-index`, `clinical-copilot`, `payer-<id>`).

## Query the graph

Run `cypher/lineage.cypher` with `{subject: "subject-5023649c"}` (the featured "Mahantesh Hiremath" patient). It returns paths from the subject through modeled records, derivatives, stores, and consumers. The app uses that same statement through its embedded Relate API.

Always distinguish a proposed action from an acknowledged deletion. This graph is synthetic and incomplete by design: a path query cannot discover unmodeled copies, third-party backups, or whether model weights require remediation. Never claim that the demo executed deletion.
