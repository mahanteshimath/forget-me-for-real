# Forget Me For Real — graph guide for agents

`data/forget-me-demo.rl` is a Relate single-file store holding the erasure lineage of 12 patients from the public Synthea synthetic sample. Open it **read-only** (`relate serve --mcp stdio --database data/forget-me-demo.rl --read-only`). Only `npm run build-demo` writes it. Never run `cypher/simulate_erasure.cypher` against it: that file is for disposable copies (the browser's in-memory store, the benchmark's `:memory:` stores).

Demo video: https://youtu.be/ohNtJsmpNi8

## Graph model

All nodes carry the `:Entity` label plus one kind label, and a unique `id`, `kind`, `title`, `system`, `description`, `actionCode` and proposed `action`. Every node also has `text` (indexed by the full-text index `entity_text`) and an `embedding` (a toy local embedding of `text`: hashed character trigrams, 256 dims, indexed by the vector index `entity_embedding`). Subjects carry `identifiers` (first and last name, birth date, town, up to 3 active conditions).

| Pattern | Meaning |
| --- | --- |
| `(:Subject)-[:HAS_RECORD]->(:Record)` | Source record tied to the person (real Synthea rows); `lastYear` = latest activity |
| `(:Record)-[:GOVERNED_BY]->(:RetentionRule {law, years})` | A legal duty to keep the record: restrict, don't erase |
| `(:Record\|Derived\|Embedding)-[:DERIVED_INTO]->(:Derived\|Embedding)` | A modeled copy made from upstream data |
| `(:Entity)-[:STORED_IN]->(:Store)` | A system holding the object (payers are third-party stores) |
| `(:Derived\|Embedding)-[:CONSUMED_BY]->(:Consumer)` | A service known to use that exact object |
| `(:Store)-[:READ_BY]->(:Consumer)` | A service reading a whole store; with no `CONSUMED_BY` edge it is a blind spot |
| `(:Subject)-[:REQUESTED]->(:ErasureRequest {status, law, receivedOn})` | A synthetic pending erasure request (3 subjects, incl. the featured one) |

An `Embedding` with `shared: true` (id `chunk-<a>-<b>`) mixes two subjects' notes: redact and re-embed, never delete. Subject-specific ids use the first 8 characters of the Synthea id (`subject-43dbb5e5`, `ehr-43dbb5e5`, `emb-43dbb5e5-1`). Stores and consumers are shared (`vector-index`, `clinical-copilot`, `payer-<id>`). The featured subject is `subject-43dbb5e5` (Rodney Hessel), who shares a chunk with `subject-843db947`. Five `orphan-*` objects mention him but have only a `STORED_IN` edge (no lineage): they are synthetic plants that `suspected_copies` should find and `trace` cannot.

## Named queries (`cypher/`)

| File | Params | Answers |
| --- | --- | --- |
| `subjects` | — | every subject |
| `trace` | `subject` | every path from the subject to records, copies, stores, readers |
| `deletion_order` | `subject` | the plan: phase 1 readers, 2 copies deepest-first, 3 sources (restrict if retained), 4 verify stores |
| `shared_chunks` | `subject` | copies that also hold another subject, with both paths |
| `retention_blocks` | `subject` | records a rule says to keep, and until when |
| `blind_spots` | `subject` | readers of the subject's stores with no lineage |
| `suspected_copies` | `subject` | objects that mention the subject (full-text + toy vector search) but no lineage path reaches: investigate, then link or purge |
| `blast_radius` | `node` | everything downstream of one node, all subjects |
| `holders` | `store` | which subjects a store still holds |
| `search` | `text` | full-text search (BM25) over every record and copy |
| `verify` | `subject` | erasable vs restricted paths left (after a simulated erasure) |
| `can_store` | `subject`, `store` | agent guard: `deny` if `(s)-[:REQUESTED]->(:ErasureRequest {status:'pending'})` exists or the store is untracked (served by `mcp/guard.mjs`) |
| `import_openlineage` | `rows` (from `lib/openlineage.js`) | writes OpenLineage RunEvents as `DERIVED_INTO` / `STORED_IN` edges; **writes**, so temp copies only (`npm run import-openlineage`) |
| `real_lineage_trace` | `subject` | models and exposures downstream of one subject's source rows. Runs on the in-memory real-lineage graphs (`jaffleGraph()` in `lib/dbt.js`, `marquezGraph()` in `lib/openlineage.js`), not on `forget-me-demo.rl` |

## Rules for answers

Always separate a **proposed** action from an **acknowledged** deletion: nothing in this repo deletes real data. The graph is synthetic and incomplete by design. A path query cannot find unmodeled copies; `suspected_copies` can flag some by content (a suspicion, not proof), but nothing here sees third-party backups or decides whether model weights need remediation. Say so when it matters, and name blind spots. Legal framing is GDPR Art. 17 and India's DPDP Act 2023, not HIPAA. Retention rules are simplified; not legal advice.
