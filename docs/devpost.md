# Devpost submission draft: Forget Me For Real

Paste each section into the matching Devpost field. Numbers come from [results.md](results.md) and can be checked with `npm run benchmark`.

## Project name

Forget Me For Real

## Tagline (≤ 200 chars)

Delete my data: Forget Me finds the 110 copies your patient database doesn't know about, and plans a safe erasure with Relate running live in your browser.

## Links

- Live demo: https://main.d1aovixihymb86.amplifyapp.com/
- Repo: https://github.com/mahanteshimath/forget-me-for-real
- Video: *(upload `brag-output/brag.mp4` to YouTube or Vimeo and paste the link here)*

## Built with (tech tags)

relate, cypher, neo4j, webassembly, graph-database, embedded-database, mcp, model-context-protocol, javascript, node.js, react, react-flow, dagre, vite, synthea, gdpr, dpdp, privacy-engineering, data-lineage, full-text-search, healthcare, aws-amplify, playwright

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
- **In what order?** A safe deletion order: stop the readers first, purge copies deepest-first, erase or restrict the sources, then verify each store.
- **Did it work?** *Simulate erasure* runs the plan inside a Relate transaction in the browser, re-runs the trace (**0 erasable paths remaining, 6 kept under restriction**), shows each row moving from proposed to acknowledged to verified, and then rolls everything back.
- **Export:** CSV for the spreadsheet people, JSON for systems, and a print view for the file.

The app never claims anything was actually deleted. Every action is a proposal, and the simulation is labeled as one.

## How it uses Relate

**Mode: single file.** One committed store, `data/forget-me-demo.rl` (about 250 KB, 217 nodes, 515 relationships), is used four ways:

1. **In the browser, live.** `@relate/relate-wasm` runs every query in the tab: trace, blast radius, holders, shared chunks, retention, blind spots, deletion order, full-text search and verify. The query time shown in the UI is measured in your browser, not precomputed. "View the Cypher" shows the named query and the live `PROFILE` plan Relate returns.
2. **In Node.** `@relate/relate` (embedded) builds the store from Synthea CSVs, runs a self-check, and powers the benchmark. Everything except the builder opens the store read-only.
3. **From the CLI.** `relate query -d data/forget-me-demo.rl --read-only ...`. The README has five copy-paste queries with real output.
4. **From an agent.** `relate serve --mcp stdio --database data/forget-me-demo.rl --read-only` lets Claude, Copilot or any MCP client ask, for example, "Which patients does the RAG vector index still hold, and what reads it?"

**What the graph models:** `Subject -HAS_RECORD-> Record -DERIVED_INTO*-> Derived/Embedding -STORED_IN-> Store -READ_BY-> Consumer`, plus `CONSUMED_BY` from specific objects to readers, and `Record -GOVERNED_BY-> RetentionRule {law, years}`.

**Relate features used:** single-file store, uniqueness constraint and property indexes, a full-text index with `SEARCH`, quantified path patterns, `EXISTS`/`COUNT` subqueries, transactions with rollback (in WASM), `PROFILE`, the CLI, the MCP server, and `relate push --dry-run` to show the path from a local file to Neo4j Aura.

All the queries live as 11 named `.cypher` files in `cypher/`: `trace`, `blast_radius`, `holders`, `shared_chunks`, `retention_blocks`, `deletion_order`, `blind_spots`, `search`, `simulate_erasure`, `verify` and `subjects`. The browser, Node, the benchmark, the CLI and the MCP examples all run the same files, so the README examples can't drift from what the app runs.

## How I built it

1. **Data.** `npm run fetch-data` downloads the public Synthea synthetic patient sample (MITRE). Patients, encounters, conditions and claims are real Synthea rows. The derived copies, stores, consumers and retention rules are **modeled** on top of them. The README says exactly which is which.
2. **Graph build.** `npm run build-demo` seeds the `.rl` file with the embedded Node API and runs a self-check: node and edge counts, that the shared chunk links two subjects, that retention rules attach, and that every query returns rows.
3. **App.** React, React Flow and dagre draw a left-to-right lineage map. Vite serves `/api/graph.json`, exported from the committed `.rl`, which the browser loads into Relate WASM. After that, everything is Cypher in the tab.
4. **Proof.** `npm run benchmark` plants the comparison across all 12 patients and writes `docs/results.md`.

Setup for judges is `npm install && npm run dev`. The `.rl` file is committed, so there is no download, database server or API key.

## Results

Measured on the committed store across 12 patients (`npm run benchmark`, [results.md](https://github.com/mahanteshimath/forget-me-for-real/blob/main/docs/results.md)):

| | Record-only delete | Forget Me (graph trace) |
| --- | ---: | ---: |
| Personal-data objects found | **72 / 182** (40%) | **182 / 182** (100%) |
| Derived copies left behind | 110 of 110 | 2 shared chunks, kept for the other patient and queued for redaction |
| Paths a re-trace still sees | 0, a false "done" | 0 erasable, 72 restricted under retention |
| Shared-chunk conflicts caught | 0 | 2 |
| Retention blocks found | 0 | 60 |
| Blind-spot readers flagged | 0 | 36 |

The most important row is the third. After a record-only delete, re-running the trace finds **nothing**, because the orphaned copies no longer connect to the patient. The naive check passes while 110 copies remain. The graph plan removes copies before their sources, so verification means something.

Query timings on a laptop (AMD Ryzen AI 5 PRO, Node, median of 30 warm runs) for the featured patient: trace 2.64 ms, deletion order 1.13 ms, holders 0.59 ms, verify 0.42 ms, and everything else under 0.35 ms. The store is small (217 nodes, 515 relationships), so these numbers show the app is interactive, not that it scales. The browser shows its own live timings.

## Challenges

- **Being honest about "live."** An early version served pre-built JSON and showed a query time, which was misleading. I moved every query into Relate WASM in the browser, so the timing and the PROFILE plan you see come from your own tab.
- **A blast-radius bug that was really a modeling gap.** Clicking the RAG vector index showed "0 downstream," but the map clearly showed the copilot reading from it. `CONSUMED_BY` started from the embedding, not the store. Adding `(:Store)-[:READ_BY]->(:Consumer)` fixed it, and also made blind spots possible: a reader with `READ_BY` but no `CONSUMED_BY` lineage is exactly the thing nobody mapped.
- **The orphan trap.** My first benchmark said record-only deletion "verified clean." That was the point I was trying to make, but I had to make the benchmark count the orphaned copies directly instead of trusting the re-trace.
- **Shared data.** A delete-everything plan is wrong when one chunk holds two people's text. Modeling the shared chunk as a node reachable from both subjects made the conflict visible as a path in both directions.
- **Windows file locks.** An open store locks its file, so the benchmark and the self-check seed fresh temporary stores instead of copying the committed one.

## Limits (read this before trusting a result)

- The graph only knows what is modeled. It cannot discover unmodeled copies, third-party backups, logs, or caches.
- It cannot tell whether trained model weights need remediation. It can only point at the training set.
- "0 erasable paths" means the **modeled plan** is complete, not that data is gone. Nothing in this demo deletes anything. The simulation is rolled back.
- Retention periods are illustrative and aren't legal advice.
- The derived copies are synthetic and modeled on top of synthetic Synthea patients. There is no real patient data.

## Accomplishments I'm proud of

- A record-only vs graph toggle that makes the problem obvious in one click.
- Graph-native findings a flat table can't produce: shared-chunk redaction, retention restriction with the path to the law, blind spots, and a safe deletion order.
- A closed loop: plan, simulate in a transaction, re-trace, see 0 erasable paths, roll back.
- One set of named Cypher files that runs the same way in the browser, Node, the CLI and an MCP agent.

## What I learned

The hard part of erasure isn't deleting. It's knowing what exists and in what order to remove it, and that is a path question. A single-file embedded graph handles this comfortably. Shipping the same `.rl` to a browser tab, a CLI and an agent without a server changes how easily a privacy team can adopt a tool like this.

## What's next

- Connectors that build the lineage from real metadata: dbt manifests, vector-store collection metadata, and CRM export logs.
- Acknowledgement tracking per system owner, with signed receipts.
- `relate push` to Neo4j Aura for an organization-wide lineage store, with the single-file version kept as an offline audit copy.
- Packaging the Synthea-to-lineage importer as a reusable Relate extension.

## Disclosure

- Built for the Relate by Neo4j Hackathon. It is not affiliated with or endorsed by Neo4j.
- **AI tools:** GitHub Copilot (agent mode in VS Code) helped write code, Cypher, tests, the benchmark, the docs and the launch video. I chose the design and checked the outputs.
- **Third-party:** React, React Flow, dagre, Vite, fflate, Synthea sample data (MITRE), Hyperframes for the video, ffmpeg, Playwright.
- **Reused code:** the repo started from my earlier ZebraTrail prototype (an HPO rare-disease graph). It is not part of this entry and lives on the `zebratrail` branch. Nothing on `main` uses it.
