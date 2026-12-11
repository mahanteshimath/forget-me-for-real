# Devpost submission draft: Forget Me For Real

Paste each section into the matching Devpost field. Numbers come from [results.md](results.md) and can be checked with `npm run benchmark`.

## Project name

Forget Me For Real

## Tagline (≤ 200 chars)

Delete my data: Forget Me finds the 110 copies your patient database doesn't know about, and plans a safe erasure with Relate running live in your browser.

## Links

- Live demo: https://main.d1aovixihymb86.amplifyapp.com/
- Repo: https://github.com/mahanteshimath/forget-me-for-real
- Video: https://youtu.be/ohNtJsmpNi8

## Built with (tech tags)

relate, cypher, neo4j, webassembly, graph-database, embedded-database, mcp, model-context-protocol, javascript, node.js, react, react-flow, dagre, vite, synthea, gdpr, dpdp, privacy-engineering, data-lineage, openlineage, dbt, marquez, full-text-search, vector-search, healthcare, aws-amplify, github-actions, playwright

## Screenshots (upload in this order, with captions)

| # | File | Caption |
| --- | --- | --- |
| 1 | `docs/demo.gif` | Pick a patient, compare record-only and graph, and see the blast radius. |
| 2 | `docs/screenshots/01-hero.png` | A privacy officer's question: where is every copy of this patient? |
| 3 | `docs/screenshots/02-lineage-map.png` | Lineage map for Rodney Hessel, from the subject through records, derived copies, stores, and readers. |
| 4 | `docs/screenshots/03-record-only-vs-graph.png` | Record-only delete: 27 of 33 objects greyed out, meaning missed. |
| 5 | `docs/screenshots/04-blast-radius-holders.png` | The RAG vector index: two services read it, and it holds 12 patients. |
| 6 | `docs/screenshots/05-fulltext-search.png` | Full-text search over records with a Relate full-text index. |
| 7 | `docs/screenshots/06-findings.png` | Findings: a shared chunk (redact), retention blocks (restrict), and blind spots. |
| 8 | `docs/screenshots/07-deletion-plan.png` | Deletion plan with an order, a "why" path per row, a status, and CSV/JSON/print export. |
| 9 | `docs/screenshots/08-simulated-verify.png` | Simulated in a Relate transaction: 0 erasable paths, 6 kept under restriction. |
| 10 | `docs/screenshots/09-after-erasure-trace.png` | Re-trace after the simulation, then rolled back. |
| 11 | `docs/screenshots/10-cypher-profile.png` | View the Cypher: the named query and its live PROFILE plan from Relate WASM. |
| 12 | `docs/screenshots/11-laptop-1366.png` / `12-mobile.png` | Readable on a laptop and on a phone. |
| 13 | `docs/screenshots/13-suspected-copies.png` | Suspected copies: objects that mention the patient but no lineage path reaches, found by full-text plus toy vector search. |
| 14 | `docs/screenshots/14-agent-guard.png` | Agent guard: an MCP tool denies writing a patient's data while their erasure request is pending. |
| 15 | `docs/architecture.drawio.png` | Architecture: one committed Relate file, queried with the same Cypher by the browser, CLI, MCP agents, benchmark and CI. |

## New since submission (paste as an update)

- **New demo video and architecture diagram.** A 2:16 walkthrough at https://youtu.be/ohNtJsmpNi8 and a numbered architecture diagram ([`architecture.drawio.png`](architecture.drawio.png), editable [`.drawio`](architecture.drawio)) showing how the build, the single-file store, web delivery, agents and the write paths fit together.
- **Suspected copies (no lineage).** A new `suspected_copies.cypher` fuses Relate's full-text index with a vector index over a toy local embedding to flag objects that mention a patient but that no lineage path reaches. On 5 planted synthetic orphans the benchmark compares record-only, lineage trace and similarity search (numbers under Results) and fails if recall or false positives regress.
- **Erasure guard for AI agents.** `npm run mcp:guard` starts a small MCP server with `can_store`, `erasure_plan` and `who_holds`, each backed by a named Cypher file on the read-only store. An agent asking to put a patient's note into the RAG index gets `deny` while that patient's erasure request is pending.
- **From real metadata.** An OpenLineage importer (script and a Relate extension, `relate run openlineage-to-lineage`) turns RunEvents from Spark, Airflow or dbt into `DERIVED_INTO`/`STORED_IN` edges on a temp copy.
- **Scale check.** The benchmark rebuilds the graph at 12, 50 and 100 Synthea subjects and reports coverage and query medians at each size, plus one larger population from a generated Synthea run (see Results).
- **Judge experience.** A 60-second guided tour (keyboard accessible, skippable), shareable deep links (`?subject=&view=&focus=&tour=1`), Open in Codespaces, and CI on Ubuntu and Windows that runs the self-check, the benchmark thresholds, the tests and the build.

---

## Inspiration

A privacy officer receives an erasure request under GDPR Article 17, or under section 12 of India's Digital Personal Data Protection Act 2023. Deleting the patient's chart is the easy part. Every system that copied the chart is the hard part.

Modern health data doesn't sit in one place. A visit becomes a structured record, and the record becomes a generated visit note. The note gets chunked and embedded into a RAG vector index so a clinical copilot can answer questions about it. A de-identified-ish row lands in a training set. A refill reminder profile goes into the marketing CRM. Claims rows feed a reporting mart and a dashboard, and payers get their own copies. Each team owns one system and knows its own corner. Nobody owns the whole map.

That hunt usually runs on spreadsheets and email threads between system owners. It fails in a predictable way: the source row is deleted, a re-check of the source finds nothing, and the request is closed while the copies stay behind. Nothing points back to them any more, so they become orphans nobody will ever find.

That is a graph problem: "everything reachable from this person, through any chain of derivations, into any store, read by any service." I wanted to see how far a single-file embedded graph database could take it, using only Cypher and no server.

I chose healthcare as the example domain because the copies are realistic and the stakes are obvious. It is deliberately not framed as HIPAA. US health privacy law gives patients rights to access and amend their records, not a general right to delete them. The legal framing here is GDPR and DPDP, with healthcare as the setting.

## What it does

Pick one of 12 synthetic patients. Forget Me For Real answers the questions a privacy officer actually has to answer:

- **Where is every copy?** A lineage map shows every path from the subject to records, derived copies (notes, chunks, embeddings, training rows, CRM profiles, mart rows), the stores that hold them, and the services that read those stores. Each row of the plan carries its own "why" path, for example *Subject → Chart → Visit note → Embedding → Vector index*.
- **What would a normal delete miss?** A *record-only / graph trace* toggle greys out everything a record-only delete never reaches. For the featured patient, Rodney Hessel, that is 27 of 33 objects.
- **What must not be deleted?** One retrieval chunk mixes Rodney's note with another patient's (Wilbur Goldner). Deleting it would damage Wilbur's data, so the graph flags it as a two-direction path: **redact, don't delete**. Records governed by a retention rule (a Massachusetts medical-records statute and a claims-retention rule) are marked **restrict until 2046 / 2033**, with the path to the rule. This follows GDPR Art. 17(3)(b).
- **Who else is affected?** Click any store to see its blast radius (which services read it) and its holders (which subjects it still contains). The RAG vector index feeds the clinical copilot and the support chatbot, and holds data for all 12 patients.
- **What can't the graph see?** Services that read a store with no lineage edge behind them are flagged as **blind spots**. The graph says honestly that it doesn't know what's in there.
- **What did nobody model?** *Suspected copies* searches every object's text by full-text and a toy local embedding for the patient's name, birth date, town and conditions, and flags matches no lineage path reaches (a notebook CSV, a cached chatbot transcript, a CRM note...). They enter the plan as *Investigate and link or purge*: suspicions, not proof.
- **In what order?** A safe deletion order: stop the readers first, purge copies deepest-first, erase or restrict the sources, then verify each store.
- **Who must be told, and by when?** GDPR Art. 19 requires telling every recipient the data was disclosed to. The plan lists each third-party store holding the patient's data (the payer) with the path that proves it, and generates a draft notice per recipient, downloadable as text. Each request carries a `receivedOn` date, and the plan header shows the Art. 12(3) due date, the days left, and a note on the DPDP equivalent.
- **Did it work?** *Simulate erasure* runs the plan inside a Relate transaction in the browser, re-runs the trace (**0 erasable paths remaining, 6 kept under restriction**), shows each row moving from proposed to acknowledged to verified, and then rolls everything back.
- **Export:** CSV for the spreadsheet people, JSON for systems, and a print view for the file.

The app never claims anything was actually deleted. Every action is a proposal, and the simulation is labeled as one.

## How it uses Relate

**Mode: single file.** One committed store, `data/forget-me-demo.rl` (about 700 KB; node and relationship counts under Results), is used four ways:

1. **In the browser, live.** `@relate/relate-wasm` runs every query in the tab: trace, blast radius, holders, shared chunks, retention, blind spots, deletion order, full-text search and verify. The query time shown in the UI is measured in your browser, not precomputed. "View the Cypher" shows the named query and the live `PROFILE` plan Relate returns.
2. **In Node.** `@relate/relate` (embedded) builds the store from Synthea CSVs, runs a self-check, and powers the benchmark. Everything except the builder opens the store read-only.
3. **From the CLI.** `relate query -d data/forget-me-demo.rl --read-only ...`. The README has five copy-paste queries with real output.
4. **From an agent.** `relate serve --mcp stdio --database data/forget-me-demo.rl --read-only` lets Claude, Copilot or any MCP client ask, for example, "Which patients does the RAG vector index still hold, and what reads it?"

**What the graph models:** `Subject -HAS_RECORD-> Record -DERIVED_INTO*-> Derived/Embedding -STORED_IN-> Store -READ_BY-> Consumer`, plus `CONSUMED_BY` from specific objects to readers, and `Record -GOVERNED_BY-> RetentionRule {law, years}`.

**Relate features used:** single-file store, uniqueness constraint and property indexes, a full-text index and a vector index with `SEARCH` (fused in one query for suspected copies), quantified path patterns, `EXISTS`/`COUNT` subqueries, transactions with rollback (in WASM), `PROFILE`, the CLI, the MCP server, a Relate extension (`relate extension init` / `relate run`) for OpenLineage import, and `relate push --dry-run` to show the path from a local file to Neo4j Aura.

All the queries live as 17 named `.cypher` files in `cypher/`: `trace`, `blast_radius`, `holders`, `shared_chunks`, `retention_blocks`, `deletion_order`, `blind_spots`, `suspected_copies`, `search`, `simulate_erasure`, `verify`, `subjects`, `can_store`, `import_openlineage`, `real_lineage_trace`, `recipient_notices` and `erasure_request`. The browser, Node, the benchmark, the CLI, the MCP examples and the agent guard all run the same files, so the README examples can't drift from what the app runs.

## How I built it

1. **Data.** `npm run fetch-data` downloads the public Synthea synthetic patient sample (MITRE). Patients, encounters, conditions and claims are real Synthea rows. The derived copies, stores, consumers and retention rules are **modeled** on top of them. The README says exactly which is which.
2. **Graph build.** `npm run build-demo` seeds the `.rl` file with the embedded Node API and runs a self-check: node and edge counts, that the shared chunk links two subjects, that retention rules attach, and that every query returns rows.
3. **App.** React, React Flow and dagre draw a left-to-right lineage map. Vite serves `/api/graph.json`, exported from the committed `.rl`, which the browser loads into Relate WASM. After that, everything is Cypher in the tab.
4. **Proof.** `npm run benchmark` plants the comparison across all 12 patients and writes `docs/results.md`.

Setup for judges is `npm install && npm run dev`. The `.rl` file is committed, so there is no download, database server or API key.

## Results

Measured on the committed store across 12 patients (`npm run benchmark`, [results.md](https://github.com/mahanteshimath/forget-me-for-real/blob/main/docs/results.md)). The block below is written by the benchmark:

<!-- benchmark:start -->
| | Record-only delete | Forget Me (graph trace) |
| --- | ---: | ---: |
| Personal-data objects found (records + derived copies) | **72 / 182** (40%) | **182 / 182** (100%) |
| Derived copies left in stores after the delete | 110 of 110 | 2 (shared chunks, kept for the other patient and queued for redaction) |
| Paths a re-trace can still see from the patient | 0 (the orphans are invisible: the false "done") | 0 erasable, 72 restricted under retention |
| Shared-chunk conflicts caught (would damage another patient) | 0 | 2 |
| Retention blocks found (restrict, don't erase) | 0 | 60 |
| Blind-spot readers flagged (read a store, no lineage) | 0 | 36 |
| Third-party recipients to notify under GDPR Art. 19 (with a proof path) | 0 | 12 |

Unmodeled copies (5 planted, no lineage edge): record-only 0/5, lineage trace 0/5, similarity search (`suspected_copies`) 5/5, 0 false positives across all 12 subjects. At scale (949 generated Synthea subjects, 4,745 planted orphans): planted recall 96.4%, 297 false positives from shared surnames (precision 93.9%), 124 subjects (13.1%) with at least one.

Query medians for Rodney Hessel on the 225-node / 523-relationship store (embedded Relate in Node, one laptop, median of 30 warm runs): `trace` 3.2 ms, `deletion_order` 1.8 ms, `suspected_copies` 1.9 ms, `verify` 0.5 ms, `search` 0.2 ms. Scaling to more subjects is measured in [docs/results.md](https://github.com/mahanteshimath/forget-me-for-real/blob/main/docs/results.md#scaling-same-model-more-synthea-subjects); these are not claims beyond the sizes measured.
<!-- benchmark:end -->

The most important row is the third. After a record-only delete, re-running the trace finds **nothing**, because the orphaned copies no longer connect to the patient. The naive check passes while 110 copies remain. The graph plan removes copies before their sources, so verification means something.

### Real metadata (not hand-modeled)

The same questions, on lineage nobody here wrote: the `manifest.json` that `dbt parse` writes for dbt-labs' public `jaffle_shop_duckdb` sample (with the `catalog.json` from `dbt docs generate`), and Marquez's seed OpenLineage RunEvents. Both are Apache-2.0, pinned to a commit, and listed with the exact commands in `data/samples/SOURCES.md`. The block below is written by the benchmark. In the app, switch **Dataset** to *jaffle_shop (real dbt lineage)*.

<!-- real:start -->
| | jaffle_shop (dbt manifest) | Marquez food_delivery (OpenLineage events) |
| --- | ---: | ---: |
| Source | [dbt-labs/jaffle_shop_duckdb](https://github.com/dbt-labs/jaffle_shop_duckdb/tree/20cc904370818ceab08cf19f8fd196e9e81def88) @ `20cc904`, Apache-2.0 | [MarquezProject/marquez](https://github.com/MarquezProject/marquez/tree/180f37b22387146187af1ef0279e3ee1d1ccd789) @ `180f37b`, Apache-2.0 |
| Models / datasets built by a job | 5 (2 tables, 3 views) | 5 |
| Source tables (seeds, or datasets no job feeds) | 3 | 8 |
| Lineage edges imported | 8 lineage + 8 `STORED_IN` | 13 lineage + 13 `STORED_IN` |
| Exposures / jobs that only read | 0 | 1 |
| Personal-data columns detected (name, tag or "PII" in the description) | 6 direct + 5 linkable | 16 direct + 4 linkable |
| Downstream models reached from one customer's source rows | 5 (2 tables, 3 views) for Michael P. | 4 (4 tables, 0 views) for the synthetic customer |
| Exposures / jobs reached | 0 | 1 |
| Reached models that carry a personal-data column | 4 of 5 | 3 of 4 |
| A source-only delete misses (that customer) | 5 of 5 | 4 of 4 |
| All 100 customers: copies left after a source-only delete | 386 of 386 | 4 of 4 (1 customer) |
| After the graph plan: copies left, erasable paths | 0, 0 | 0, 0 |

The edges are the projects' own metadata: dbt's `depends_on` and Marquez's RunEvent inputs and outputs, read by `lib/dbt.js` and `lib/openlineage.js`.
What we add: which customer's rows sit in which source table (jaffle_shop: the seed CSVs' own `user_id` and `order_id` keys; Marquez: one synthetic customer in `public.customers`)
and the assumption that every model reading that source holds the customer's rows. Graphs (714 nodes / 1409 relationships for jaffle_shop, 8 / 12 for Marquez)
are built in memory by `cypher/real_lineage_trace.cypher` and the existing plan queries; no store file is written.
<!-- real:end -->

The edges are the projects' own. What we add, and label as modeled, is which customer's rows sit in which source table and the assumption that every model reading that source holds those rows.

## Challenges

- **Being honest about "live."** An early version served pre-built JSON and showed a query time, which was misleading. I moved every query into Relate WASM in the browser, so the timing and the PROFILE plan you see come from your own tab.
- **A blast-radius bug that was really a modeling gap.** Clicking the RAG vector index showed "0 downstream," but the map clearly showed the copilot reading from it. `CONSUMED_BY` started from the embedding, not the store. Adding `(:Store)-[:READ_BY]->(:Consumer)` fixed it, and also made blind spots possible: a reader with `READ_BY` but no `CONSUMED_BY` lineage is exactly the thing nobody mapped.
- **The orphan trap.** My first benchmark said record-only deletion "verified clean." That was the point I was trying to make, but I had to make the benchmark count the orphaned copies directly instead of trusting the re-trace.
- **Shared data.** A delete-everything plan is wrong when one chunk holds two people's text. Modeling the shared chunk as a node reachable from both subjects made the conflict visible as a path in both directions.
- **Windows file locks.** An open store locks its file, so the benchmark and the self-check seed fresh temporary stores instead of copying the committed one.

## Limits (read this before trusting a result)

- The graph only knows what is modeled. `suspected_copies` can flag copies with no lineage by content, but only in stores loaded into the graph. It uses a toy local embedding (character trigrams: spelling, not meaning) and a hand-set threshold tuned on 5 planted, synthetic orphans, so its 5/5 shows the query works on this model, not real-world recall. It cannot see third-party backups, logs, or caches.
- Scaling was measured at 12, 50 and 100 subjects (the most the public Synthea sample yields after the demo's filter) and at one larger population from a generated Synthea run (seed 42). Nothing beyond that. At the larger size `suspected_copies` also flagged other people's planted orphans because of shared surnames; the numbers are under Results.
- It cannot tell whether trained model weights need remediation. It can only point at the training set.
- "0 erasable paths" means the **modeled plan** is complete, not that data is gone. Nothing in this demo deletes anything. The simulation is rolled back.
- Retention periods are illustrative and aren't legal advice. The Art. 12(3) due date and the Art. 19 recipient list only reflect the modeled lineage (one payer per patient); they do not decide whether a duty or an exemption applies, and the notices are drafts that nothing sends.
- On the real-metadata datasets the table-level edges come from the projects' own metadata, but which customer's rows reach which model is an assumption: a manifest says which tables feed which, not which rows. Personal-data columns are found by name, tag or "PII" in the description.
- The derived copies are synthetic and modeled on top of synthetic Synthea patients. There is no real patient data.

## Accomplishments I'm proud of

- A record-only vs graph toggle that makes the problem obvious in one click.
- Graph-native findings a flat table can't produce: shared-chunk redaction, retention restriction with the path to the law, blind spots, and a safe deletion order.
- A closed loop: plan, simulate in a transaction, re-trace, see 0 erasable paths, roll back.
- One set of named Cypher files that runs the same way in the browser, Node, the CLI and an MCP agent.

## What I learned

The hard part of erasure isn't deleting. It's knowing what exists and in what order to remove it, and that is a path question. A single-file embedded graph handles this comfortably. Shipping the same `.rl` to a browser tab, a CLI and an agent without a server changes how easily a privacy team can adopt a tool like this.

## What's next

- More connectors that build the lineage from real metadata: dbt manifests, vector-store collection metadata, and CRM export logs (OpenLineage RunEvents already work).
- Acknowledgement tracking per system owner, with signed receipts.
- `relate push` to Neo4j Aura for an organization-wide lineage store, with the single-file version kept as an offline audit copy.
- A real embedding model (run locally) in place of the toy one, with recall measured on unplanted data.

## Disclosure

- Built for the Relate by Neo4j Hackathon. It is not affiliated with or endorsed by Neo4j.
- **AI tools:** GitHub Copilot (agent mode in VS Code) helped write code, Cypher, tests, the benchmark, the docs and the launch video. I chose the design and checked the outputs.
- **Third-party:** React, React Flow, dagre, Vite, fflate, the MCP TypeScript SDK and zod (agent guard), the OpenLineage RunEvent format (spec only, no library), Synthea sample data (MITRE), Hyperframes for the video, ffmpeg, Playwright. The toy embedding is local code, not an AI model; the app calls no AI service.
- **Reused code:** the repo started from my earlier ZebraTrail prototype (an HPO rare-disease graph). It is not part of this entry and lives on the `zebratrail` branch. Nothing on `main` uses it.
