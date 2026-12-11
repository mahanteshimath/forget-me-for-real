# Forget Me For Real

[![CI](https://github.com/mahanteshimath/forget-me-for-real/actions/workflows/ci.yml/badge.svg)](https://github.com/mahanteshimath/forget-me-for-real/actions/workflows/ci.yml) [![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/mahanteshimath/forget-me-for-real?quickstart=1)

**One erasure request, every copy: a graph trace of a patient's data through notes, embeddings, training sets and CRMs, with a safe deletion plan, running live in Relate in your browser.**

<table>
  <tr>
    <td width="50%"><a href="https://youtu.be/ohNtJsmpNi8"><img src="https://img.youtube.com/vi/ohNtJsmpNi8/maxresdefault.jpg" alt="Watch the 2:16 demo video on YouTube"></a></td>
    <td width="50%"><img src="docs/demo.gif" alt="Pick a patient, compare record-only deletion with the graph trace, check blast radius and findings, then verify"></td>
  </tr>
  <tr>
    <td align="center"><a href="https://youtu.be/ohNtJsmpNi8"><b>▶ Watch the demo video (2:16)</b></a></td>
    <td align="center">The app, running Relate in the browser</td>
  </tr>
</table>

**[Live demo](https://main.d1aovixihymb86.amplifyapp.com/)** · **[Video](https://youtu.be/ohNtJsmpNi8)** · [Results](docs/results.md) · [Architecture](#architecture) · Built for the Relate by Neo4j Hackathon (not affiliated with or endorsed by Neo4j).

**Contents:** [Try it in 60 seconds](#for-judges-try-it-in-60-seconds) · [Use case](#use-case) · [Architecture](#architecture) · [How it uses Relate](#how-it-uses-relate) · [Setup and run](#setup-and-run) · [Real metadata](#real-metadata-dbt-and-openlineage) · [Results](#results) · [Where the data lives](#where-the-data-lives) · [Limitations](#limitations) · [Disclosure](#disclosure)

## For judges: try it in 60 seconds

1. **No install:** open the [live demo](https://main.d1aovixihymb86.amplifyapp.com/). Relate runs as WebAssembly in your tab.
2. Click **Record-only delete** to see what a normal deletion misses (6 of 33 objects reached).
3. Click the **RAG vector index** node for its blast radius, then **Simulate erasure** and **Reset**.
4. **Locally:** `git clone https://github.com/mahanteshimath/forget-me-for-real && cd forget-me-for-real && npm install && npm run dev`. The store `data/forget-me-demo.rl` is committed, so no download, server or API key is needed. Or click **Open in GitHub Codespaces** above; it runs `npm install` and forwards port 5173.
5. **Guided:** click **Take the 60-second tour** (or open [`?tour=1`](https://main.d1aovixihymb86.amplifyapp.com/?tour=1)). Five steps, arrow keys to move, Esc to skip. Every view is a shareable link: `?subject=<id>&view=graph|record-only&focus=<nodeId>&tour=1`, e.g. [the vector index blast radius in record-only view](https://main.d1aovixihymb86.amplifyapp.com/?subject=subject-43dbb5e5&view=record-only&focus=vector-index).
6. **Real lineage:** switch **Dataset** to *jaffle_shop (real dbt lineage)* ([direct link](https://main.d1aovixihymb86.amplifyapp.com/?dataset=jaffle)). The graph comes from a real dbt manifest, and the same trace, record-only comparison, blast radius and plan run on it. See [Real metadata](#real-metadata-dbt-and-openlineage).

## Use case

A privacy officer receives an erasure request under **GDPR Art. 17** or **India's DPDP Act 2023 (s.12)**. Deleting the patient's chart is easy. The copies are what get missed: the visit notes generated from it, their embeddings in a RAG index, the row in a model's training set, the refill profile in the marketing CRM, the claims-mart rows behind a dashboard, the payer that got a copy. Today that hunt usually runs on spreadsheets and email threads between system owners, and nobody can say which services read which copies.

Forget Me For Real models that lineage as a graph and answers the officer's questions:

- **Where is every copy?** A path from the subject to each record, derived copy, store, and reader.
- **What would a record-only delete miss?** Across 12 patients, deleting the records alone reaches **72 of 182** personal-data objects and leaves **all 110** derived copies orphaned. A re-trace afterwards sees **0 paths**, so the job looks done when it isn't ([results](docs/results.md)).
- **What can't I just delete?** Shared retrieval chunks that also hold another patient's text need **redaction, not deletion**. Records under a retention law are **restricted, not erased** (GDPR Art. 17(3)(b)).
- **In what order?** Stop the readers, purge copies deepest-first, erase or restrict sources, then verify each store.
- **Who must be told?** GDPR Art. 19 makes the controller notify every recipient the data was disclosed to. The graph lists each third-party store that holds the subject's data (the payer), with the path that proves it, and generates a draft notice per recipient you can download as text.
- **By when?** Each request carries a `receivedOn` date. The plan header shows the Art. 12(3) due date (one month from receipt, extendable by two months) and the days left, plus a note on the DPDP equivalent.
- **What can't the graph see?** Services that read a store but have no lineage edge get flagged as **blind spots**.
- **Did it work?** Simulate the plan inside a Relate transaction and re-trace: **0 erasable paths left, 6 restricted** (the 5 retained records are held in 6 stores, because claims sit both in the billing system and with the payer). Then roll it back.

Healthcare is the example domain because the copies are realistic and the stakes are clear. It is not a HIPAA tool: US health privacy law gives patients rights to access and amend their records, not a general right to erasure. Who benefits: privacy and DPO teams, the platform owners who get the tickets, and auditors who want the *why* behind each action.

## Architecture

[![Architecture: an offline Synthea build writes one committed Relate file; the browser, CLI, MCP agents, benchmark and CI all query it with the same Cypher; write paths run only on disposable copies; the plan runs in four phases](docs/architecture.drawio.png)](docs/architecture.drawio.png)

One committed Relate file sits in the middle and every client reads it with the same [`cypher/`](cypher) files. Only `npm run build-demo` writes it; every other write (Simulate, the OpenLineage import, the benchmark's simulations) runs on a disposable copy. Editable source: [`docs/architecture.drawio`](docs/architecture.drawio) (also as [SVG](docs/architecture.svg)).

| # | Component | Where it lives |
| ---: | --- | --- |
| 1 | Synthea CSV sample (public, synthetic) | `npm run fetch-data` → [`scripts/fetch-data.mjs`](scripts/fetch-data.mjs), saved to `data/raw/` (gitignored) |
| 2 | Lineage loader, the store's only writer | `npm run build-demo` → [`scripts/build-lineage-demo.mjs`](scripts/build-lineage-demo.mjs), [`lib/lineage.js`](lib/lineage.js) |
| 3 | Relate store: 225 nodes, 523 relationships, full-text + vector indexes | [`data/forget-me-demo.rl`](data/forget-me-demo.rl) |
| 4 | Named queries, one per question | [`cypher/`](cypher) |
| 5 | Vite plugin: snapshots the store to `/api/graph.json` | [`vite.config.js`](vite.config.js) |
| 6 | Static hosting, no backend, no API key | AWS Amplify, serving `dist/` |
| 7 | Browser: Relate WASM + React Flow | [`src/relate.js`](src/relate.js), [`src/App.jsx`](src/App.jsx), [`src/LineageGraph.jsx`](src/LineageGraph.jsx) |
| 8 | Relate CLI, read-only | `relate query --read-only` ([examples](#query-it-from-the-relate-cli)) |
| 9 | MCP: raw Cypher server + agent guard | [`.mcp.json`](.mcp.json), [`.vscode/mcp.json`](.vscode/mcp.json), [`mcp/guard.mjs`](mcp/guard.mjs) |
| 10 | AI agents (Claude Code, Copilot) | [`AGENTS.md`](AGENTS.md) gives them the schema and the named queries |
| 11 | OpenLineage import, temp copies or your own `.rl` | [`scripts/import-openlineage.mjs`](scripts/import-openlineage.mjs), [`lib/openlineage.js`](lib/openlineage.js), [`extensions/openlineage-to-lineage/`](extensions/openlineage-to-lineage) |
| 12 | Benchmark: record-only vs graph trace | [`scripts/benchmark-lineage.mjs`](scripts/benchmark-lineage.mjs) → [`docs/results.md`](docs/results.md) |
| 13 | CI on Ubuntu and Windows | [`.github/workflows/ci.yml`](.github/workflows/ci.yml), [`test/`](test) |
| 14 | Real lineage (dbt manifest, Marquez OpenLineage events), pinned and committed | `npm run fetch-real-lineage` → [`scripts/fetch-real-lineage.mjs`](scripts/fetch-real-lineage.mjs), [`data/samples/`](data/samples), [`lib/dbt.js`](lib/dbt.js), [`lib/openlineage.js`](lib/openlineage.js) |

The erasure plan ([`cypher/deletion_order.cypher`](cypher/deletion_order.cypher)) runs in four phases: **A** stop the readers, **B** purge copies deepest-first (shared chunks are redacted and re-embedded), **C** erase the sources or restrict those under retention, **D** verify each store. Two more phases are added from other queries: **E** investigate suspected copies, **F** notify third-party recipients (GDPR Art. 19, [`cypher/recipient_notices.cypher`](cypher/recipient_notices.cypher)). Every action is *proposed*; nothing in this repo deletes real data.

## How it uses Relate

**Mode: single file.** One committed store, [`data/forget-me-demo.rl`](data/forget-me-demo.rl) (~700 KB, mostly the toy embedding vectors), opened three ways:

| Where | How | Access |
| --- | --- | --- |
| Browser | `@relate/relate-wasm` loads the store's graph and runs every query live in the tab | in-memory copy; Simulate runs in a transaction and rolls back |
| Node (build, self-check, benchmark) | `@relate/relate` embedded | read-only, except `build-demo`, which writes it |
| CLI and MCP | `relate query` / `relate serve --mcp stdio` | `--read-only` |

Writes that must not touch the store (the self-check's simulated erasure, the benchmark's per-subject simulations, the OpenLineage import, tests) go to `Database.open(":memory:")` copies seeded from it. The benchmark's Scaling section keeps on-disk `.rl` files so its timings reflect file mode. Directory mode is unused: one versioned, committable file is the point.
**Why this mode.** A lineage graph for one request is small, private, and worth versioning next to the code. A single file means no server: judges clone and run it, the browser runs the same Cypher as an agent, and the evidence ships with the repo. The live site has no backend and serves the store's snapshot as a static file plus the WASM engine.

**What the graph models.**

```mermaid
graph LR
  S[Subject] -- HAS_RECORD --> R[Record]
  R -- GOVERNED_BY --> L[RetentionRule]
  R -- DERIVED_INTO --> D[Derived: note, training row, CRM profile, mart rows]
  D -- DERIVED_INTO --> E[Embedding / shared chunk]
  R & D & E -- STORED_IN --> T[Store]
  D & E -- CONSUMED_BY --> C[Consumer]
  T -- READ_BY --> C
```

225 nodes and 523 relationships: 12 subjects, 72 records, 110 derived copies (one shared chunk mixes two patients' notes), 16 stores (10 internal systems, 6 third-party payers), 6 consumers (2 with no lineage), 2 retention rules, 3 synthetic pending erasure requests (for the [agent guard](#agent-guard)), and 5 planted "orphan" copies that mention the featured patient but have no lineage edge (see [Suspected copies](#suspected-copies-no-lineage)).

### Suspected copies (no lineage)

A lineage trace only finds copies someone modeled. `suspected_copies.cypher` looks for the rest by content: it searches
the full-text index for the subject's identifiers (name, birth date, town, active conditions), fuses that with Relate's
vector index over a **toy local embedding** (hashed character trigrams, 256 dims, built in JS with no model and no network;
it measures shared spelling, not meaning), drops anything a `HAS_RECORD|DERIVED_INTO` path already reaches, and keeps
matches that name the last name plus one more identifier. Each hit comes with its store, scores, matched terms and a reason,
and lands in the plan as *Investigate and link or purge* (proposed). The 5 orphans are synthetic plants; the benchmark
scores recall and false positives across every subject (see [docs/results.md](docs/results.md)).

**The queries** live in [`cypher/`](cypher), one file per question, shared by the browser, the CLI, the benchmark and agents:

| File | Question | Relate features |
| --- | --- | --- |
| `trace` | every path from the subject | quantified path pattern `(()-[:A\|B]->()){1,8}` |
| `blast_radius` | everything downstream of one node, all subjects | `->+` |
| `shared_chunks` | copies that also hold another subject | two-direction variable-length paths |
| `retention_blocks` | records a law says to keep | `GOVERNED_BY` + `date()` |
| `deletion_order` | safe sequence: readers, copies, sources, stores | QPP, `max(length(p))` |
| `blind_spots` | readers of a store with no lineage edge | `NOT EXISTS {}` subquery |
| `suspected_copies` | objects that mention the subject but no lineage path reaches | `SEARCH … FULLTEXT INDEX` + `SEARCH … VECTOR INDEX` fused in `CALL () { … UNION ALL … }`, `NOT EXISTS {}` |
| `holders` | reverse lookup: which subjects a store still holds | `->*` |
| `recipient_notices` | third-party stores holding the subject's data (GDPR Art. 19), with the proof path | quantified path pattern, `nodes(p)` list comprehension |
| `erasure_request` | the request's Art. 12(3) due date and days left | `date()` + `duration({months: 1})`, `duration.inDays` |
| `search` | full-text search over every record and copy | `SEARCH … FULLTEXT INDEX` (BM25) |
| `simulate_erasure` | apply the plan (writes; disposable copies only) | multi-statement, `DETACH DELETE` |
| `verify` | erasable vs restricted paths left | conditional `count` |
| `can_store` | may an agent write this subject's data to this store? | `OPTIONAL MATCH` on `(:ErasureRequest {status:'pending'})` |
| `import_openlineage` | write OpenLineage RunEvents as lineage (writes; temp copies only) | `UNWIND` + `MERGE … ON CREATE SET`, conditional labels via `FOREACH` |
| `real_lineage_trace` | every model and exposure downstream of one subject's source rows (real dbt / OpenLineage graphs) | `->+` with `min(length(p))` |

In the app, open **View the Cypher** to see each file and press **PROFILE** to see Relate's operator tree with rows and timings.

## Setup and run

Requirements: Node.js 20.19+ or 22.12+.

```bash
npm install
npm run dev        # http://localhost:5173, served from the committed data/forget-me-demo.rl
```

That's it. Optional:

```bash
npm run benchmark  # record-only vs graph for all 12 subjects + scaling at 12/50/100; writes docs/results.md and the Results blocks in README/devpost
npm run build      # static site in dist/ (graph snapshot + WASM), as deployed to AWS Amplify
npm run fetch-data # download the public Synthea CSV sample to data/raw/
node scripts/fetch-data.mjs --generate 1000   # optional: run the public Synthea generator (Java 17+, seed 42) for the larger benchmark rows; without Java it says so and keeps the public sample
npm run fetch-real-lineage # re-download the pinned jaffle_shop seeds and Marquez events into data/samples/ (add `-- --parse` with dbt-duckdb installed to regenerate manifest.json and catalog.json)
npm run build-demo # rebuild data/forget-me-demo.rl from it and run the self-check (SUBJECTS=n to change the subject count, max 100; the committed store uses 12)
npm test           # node:test: agent guard decisions, OpenLineage import
```

Behind a TLS-inspecting proxy, set `NODE_OPTIONS=--use-system-ca` for `fetch-data`.

### Query it from the Relate CLI

Install the CLI:

```powershell
irm https://relatedb.ai/install.ps1 | iex            # Windows
```
```bash
curl -sSfL https://relatedb.ai/install.sh | bash     # macOS / Linux
```

Five questions, with real output from the committed store (`relate` 1.6.0):

```bash
# 1. Which patients does the RAG vector index still hold?
relate query -d data/forget-me-demo.rl --read-only --param store=vector-index < cypher/holders.cypher
```
```text
| "subject-43dbb5e5" | "Rodney Hessel"        | 4 | ["Note embedding 1", "Shared retrieval chunk", "Note embedding 3"] |
| "subject-843db947" | "Wilbur Goldner"       | 4 | ["Note embedding 1", "Shared retrieval chunk", "Note embedding 3"] |
| "subject-339a269d" | "Anjanette Konopelski" | 3 | ...                                                                |
... 12 rows
```

```bash
# 2. What kinds of objects does Rodney Hessel's request reach?
relate query -d data/forget-me-demo.rl --read-only --param subject=subject-43dbb5e5 \
  "MATCH (s:Subject {id: \$subject})-[:HAS_RECORD|DERIVED_INTO|STORED_IN|CONSUMED_BY|READ_BY]->+(n)
   RETURN n.kind AS kind, count(DISTINCT n) AS objects ORDER BY kind"
```
```text
consumer,6  derived,6  embedding,4  record,6  store,11
```

```bash
# 3. Which records must be kept, and until when?
relate query -d data/forget-me-demo.rl --read-only --param subject=subject-43dbb5e5 \
  "MATCH (s:Subject {id: \$subject})-[:HAS_RECORD]->(r)-[:GOVERNED_BY]->(rule:RetentionRule)
   RETURN r.title AS record, rule.law AS law, r.lastYear + rule.years AS keepUntil ORDER BY keepUntil DESC"
```
```text
| "EHR chart"               | "M.G.L. c.111 §70 (Massachusetts)" | 2046 |
| "Imaging (10 studies)"    | "M.G.L. c.111 §70 (Massachusetts)" | 2046 |
| "Labs & vitals (3694)"    | "M.G.L. c.111 §70 (Massachusetts)" | 2046 |
| "Problem list (8 active)" | "M.G.L. c.111 §70 (Massachusetts)" | 2046 |
| "Claims (285)"            | "Example organizational policy"    | 2033 |
```

```bash
# 4. Which services read this patient's data with no lineage behind them?
relate query -d data/forget-me-demo.rl --read-only --param subject=subject-43dbb5e5 < cypher/blind_spots.cypher
```
```text
| "ds-notebooks"    | "Data-science notebooks"  | "Analytics warehouse"           | 1 |
| "ds-notebooks"    | "Data-science notebooks"  | "Risk-model training set"       | 1 |
| "support-chatbot" | "Patient support chatbot" | "RAG vector index (OpenSearch)" | 4 |
```

```bash
# 5. Full-text: whose records mention diabetes?
relate query -d data/forget-me-demo.rl --read-only --param text=diabetes \
  "MATCH (n:Entity) SEARCH n IN (FULLTEXT INDEX entity_text FOR \$text LIMIT 5) SCORE AS score
   MATCH (s:Subject)-[:HAS_RECORD|DERIVED_INTO]->+(n) RETURN s.title AS subject, n.title AS title, round(score, 2) AS score"
```
```text
| "Wilbur Goldner" | "Problem list (13 active)" | 1.87 |
| "Eloise Heller"  | "Problem list (8 active)"  | 1.59 |
| "Eduardo Senger" | "Problem list (13 active)" | 1.25 |
```

(Only 3 rows: the other 2 of the top 5 hits are Subject nodes themselves, which the `->+` walk back to a subject does not return.)

(On Windows PowerShell, pipe a file instead of `<`: `Get-Content cypher/holders.cypher | relate query ...`, and write `` `$subject `` instead of `\$subject`.)

### Ask from an agent (MCP)

[`.vscode/mcp.json`](.vscode/mcp.json) and [`.mcp.json`](.mcp.json) (Claude Code) already start:

```bash
relate serve --mcp stdio --database data/forget-me-demo.rl --read-only
```

Then ask, for example: *"Using the forget-me-for-real graph, which services would still return Rodney Hessel's visit notes after we delete his EHR chart, and which of them have no lineage?"* [AGENTS.md](AGENTS.md) gives agents the schema and the named queries.

### Agent guard

The raw MCP server answers any Cypher. [`mcp/guard.mjs`](mcp/guard.mjs) is a second, narrow MCP server for agents that *write* data:
it opens the same store read-only with embedded Relate and exposes three tools, each backed by a named `cypher/` file.

| Tool | Query | Answers |
| --- | --- | --- |
| `can_store(subject, target_store)` | `can_store` | `deny` while the subject has a pending `(:ErasureRequest)` or the store is not in the graph; else `allow` |
| `erasure_plan(subject)` | `deletion_order` + `suspected_copies` + `recipient_notices` | the ordered, proposed plan, suspected copies to investigate, and the third-party recipients to notify |
| `who_holds(store)` | `holders` | which subjects a store still holds |

```bash
npm run mcp:guard          # stdio; already registered as "forget-me-guard" in .mcp.json and .vscode/mcp.json
npm test                   # node:test calls the handlers directly: deny for a pending subject, allow for another
```

Three subjects carry a synthetic pending request. Prompt: *"Before you add Rodney Hessel's discharge summary to the RAG index, check the forget-me-guard."*
The agent calls `can_store` and gets back (real output):

```json
{
  "subject": "subject-43dbb5e5",
  "name": "Rodney Hessel",
  "store": "vector-index",
  "storeTitle": "RAG vector index (OpenSearch)",
  "decision": "deny",
  "reason": "Pending erasure request request-43dbb5e5 (GDPR Art. 17 / DPDP Act 2023 s.12, received 2026-12-01): writing a new copy would create data the erasure must then chase.",
  "path": [
    "subject-43dbb5e5",
    "request-43dbb5e5"
  ]
}
```

The guard is advisory: it only helps if the agent (or its tool wrapper) calls it before writing.

### From real metadata (OpenLineage)

The demo graph is hand-modeled, but real pipelines already emit lineage. [OpenLineage](https://openlineage.io) RunEvents (from Spark, Airflow, dbt and others) name each job's input and output datasets, and that is exactly a `DERIVED_INTO` edge plus a `STORED_IN` edge. [`data/samples/openlineage/`](data/samples/openlineage) holds 3 sample events (synthetic, written for this demo): a notes pipeline embedding notes into the RAG vector index, an EHR → training-set job, and a claims → mart dbt model. The convention is that a dataset's store is the host of its namespace (`s3://note-archive` → `note-archive`) and its lineage id is the last segment of its name. A real catalog would need a mapping table.

```bash
npm run import-openlineage            # or: node scripts/import-openlineage.mjs <file-or-dir> --subject <id>
```
```text
Read 3 OpenLineage RunEvents from 3 file(s) -> 4 input/output pairs.
  note-43dbb5e5-1 --[notes-pipeline/embed_clinical_notes.summarise_and_embed]--> summary-emb-43dbb5e5 @ vector-index
  note-43dbb5e5-2 --[notes-pipeline/embed_clinical_notes.summarise_and_embed]--> summary-emb-43dbb5e5 @ vector-index
  ehr-43dbb5e5 --[ml-platform/readmission_model.build_training_set]--> readmit-train-43dbb5e5 @ training-dataset
  claims-43dbb5e5 --[dbt-finance/marts.cost_per_member]--> cost-mart-43dbb5e5 @ warehouse

trace.cypher for subject-43dbb5e5: 47 edges before, 54 after. New edges:
  + claims-43dbb5e5 -[DERIVED_INTO]-> cost-mart-43dbb5e5
  + cost-mart-43dbb5e5 -[STORED_IN]-> warehouse
  + ehr-43dbb5e5 -[DERIVED_INTO]-> readmit-train-43dbb5e5
  + note-43dbb5e5-1 -[DERIVED_INTO]-> summary-emb-43dbb5e5
  + note-43dbb5e5-2 -[DERIVED_INTO]-> summary-emb-43dbb5e5
  + readmit-train-43dbb5e5 -[STORED_IN]-> training-dataset
  + summary-emb-43dbb5e5 -[STORED_IN]-> vector-index
```

The script seeds a **temp** copy of the graph, runs [`cypher/import_openlineage.cypher`](cypher/import_openlineage.cypher), re-runs `trace`, and deletes the copy; the committed store is never written. The three new copies then show up in `deletion_order` like any modeled copy (checked in `test/openlineage.test.mjs`).

The same mapping ships as a **Relate extension** scaffolded with `relate extension init openlineage-to-lineage --lang ts` ([`extensions/openlineage-to-lineage/`](extensions/openlineage-to-lineage)), so `relate run` can import events into any store you own:

```bash
npm run extension:install                                   # relate extension check + install
relate run openlineage-to-lineage data/samples/openlineage -d ./my-lineage.rl
```
```text
openlineage-to-lineage: 3 RunEvent file(s) -> 4 input/output pairs; created 3 node(s), 7 relationship(s)
```

That output came from a seeded copy of the demo graph, never `data/forget-me-demo.rl`. Relate 1.6.0 starts an extension's executable directly, which works for the `.ts` file (shebang, Node 22.18+) on macOS/Linux but not on Windows. On Windows `npm run extension:install` installs a generated `.cmd` that is also the type-stripped JavaScript. Only `COMPLETE` events are read; column-level lineage facets are ignored.

### Optional: push to Neo4j Aura

The store's `Entity.id` uniqueness constraint gives `relate push` a merge key, so the same graph can be mirrored to Aura for a team:

```bash
relate push --to aura.env --database data/forget-me-demo.rl --dry-run
```
```text
entity                              total  created  updated  skipped  warn  merge key  policy  batches
Consumer:Entity                         6        6        0        0     0  id         add           1
Derived:Entity                         77       77        0        0     0  id         add           1
Embedding:Entity                       37       37        0        0     0  id         add           1
Entity:ErasureRequest                   3        3        0        0     0  id         add           1
Entity:Record                          72       72        0        0     0  id         add           1
Entity:Subject                         12       12        0        0     0  id         add           1
(Entity)-[:DERIVED_INTO]->(Entity)    110      110        0        0     0             add           1
(Entity)-[:STORED_IN]->(Entity)       198      198        0        0     0             add           1
...
```

This is a dry run only; the demo was not pushed to a live Aura instance. (The output above came from a temp store seeded with the same graph, since an MCP client held the committed file open.)

## Real metadata (dbt and OpenLineage)

The Synthea lineage is modeled. To show the method on lineage nobody here wrote, the benchmark and the app also run on **real project metadata** (details, commands and licenses: [data/samples/SOURCES.md](data/samples/SOURCES.md)):

- **dbt `jaffle_shop`:** the `manifest.json` that `dbt parse` writes for [dbt-labs/jaffle_shop_duckdb](https://github.com/dbt-labs/jaffle_shop_duckdb) at a pinned commit, plus the `catalog.json` from `dbt docs generate` (the project's `schema.yml` declares only some columns). Seeds, models and `depends_on` become records, derived copies and `DERIVED_INTO` / `STORED_IN` edges ([`lib/dbt.js`](lib/dbt.js)); personal-data columns are flagged by tag, by "PII" in the description, or by name from one rule list ([`lib/personal-data.js`](lib/personal-data.js)). In the app pick **Dataset: jaffle_shop (real dbt lineage)**.
- **OpenLineage:** the seed RunEvents of [MarquezProject/marquez](https://github.com/MarquezProject/marquez) (a food-delivery example), mapped by [`lib/openlineage.js`](lib/openlineage.js). Real emitters send START and COMPLETE separately with the datasets on START, so the importer now merges events per run. Benchmark only; the app does not load it.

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

```bash
npm run fetch-real-lineage            # seed CSVs + Marquez events at the pinned commits (data/samples/real-sources.json)
node scripts/fetch-real-lineage.mjs --parse   # also re-runs dbt (needs dbt-duckdb) to regenerate manifest.json and catalog.json
```

The generated files are committed, so the app, `npm run benchmark` and CI need neither the network nor dbt.

## Results

From [docs/results.md](docs/results.md) (`npm run benchmark`, 12 Synthea subjects, simulations on throwaway copies). The block below is written by the benchmark:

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

After the simulated plan, each patient keeps 6 paths under restriction: 5 retained records held in 6 record-store copies (claims sit in both the billing system and the payer). The app spells this out next to the simulation result.

## Where the data lives

- **Real (synthetic) rows:** 12 patients from the public [Synthea](https://synthea.mitre.org/) sample by MITRE: names, ages, towns, encounters, conditions, medications, claims, observations, imaging studies, payers. No real patient data.
- **Real lineage (dbt, OpenLineage):** the `jaffle_shop` manifest and catalog and Marquez's RunEvents are real project metadata, pinned to a commit ([sources, licenses, commands](data/samples/SOURCES.md)). The `jaffle_shop` customers are the sample's synthetic seed rows.
- **Modeled:** everything derived from those rows (visit notes, embeddings, the shared chunk, training rows, CRM profiles, mart rows), the 10 internal stores, the 6 consumers and their read edges, and the 2 retention rules. For the real-lineage datasets the table-level edges are real; modeled is which customer's rows sit in which source and that every reading model holds them (see [Real metadata](#real-metadata-dbt-and-openlineage)). The billing rule is an illustrative policy. The Massachusetts rule follows M.G.L. c.111 §70, simplified to "20 years after last activity". Not legal advice.
- **Files:** `data/forget-me-demo.rl` is the store. `data/raw/` (gitignored) holds the optional Synthea download. `data/samples/` holds the committed real-lineage inputs and their [SOURCES.md](data/samples/SOURCES.md). `dist/api/graph.json` and `graph-jaffle.json` are the build-time snapshots that the browser loads into Relate WASM (the jaffle_shop one is built in memory from the committed manifest; there is no second store file).
- **Network:** the app makes no calls besides loading its own files. Nothing leaves the browser; Simulate changes only the in-tab copy and rolls back.

## Limitations

Not legal advice: it only checks the modeled lineage. The Art. 12(3) and Art. 19 features show the due date and the recipients the graph knows about; they do not decide whether a duty applies, whether an exemption (Art. 17(3), Art. 19 "disproportionate effort") fits, or whether a recipient was missed. Each subject has one modeled payer, and the notices are drafts that nothing sends. A lineage graph only knows what was modeled. `suspected_copies` can flag unmodeled copies by content, but only in stores loaded into the graph, with a **toy embedding** (character trigrams: spelling, not meaning) and a **hand-set threshold** tuned on **5 planted, synthetic orphans**, so 5/5 shows the query works on this model, not real-world recall. It cannot see third-party backups or logs, or decide whether trained model weights need remediation (training rows are marked *review*). Scaling was measured at 12, 50 and 100 subjects (100 is the most the public Synthea sample yields after the demo's filter) and at one larger population from a generated Synthea run (seed 42); nothing beyond that. At that size, with five orphans planted for every subject, `suspected_copies` also flagged other people's orphans for a share of subjects because of shared surnames (generated numbers: [docs/results.md](docs/results.md#suspected-copies-at-scale-precision-on-a-population-we-did-not-write)). The committed 12-subject store and its thresholds are unchanged. The OpenLineage importer maps stores by namespace host and ids by name segment; a real catalog needs a mapping table. The real-metadata datasets prove the lineage edges are real, not that the per-customer expansion is: the manifest and RunEvents say which tables feed which, not which rows (a filter or join may keep a customer out of a model), so a model downstream of a customer's source is assumed to hold their rows. Personal-data columns are found by name, tag or "PII" in the description, so a business `address` is flagged too. `jaffle_shop` declares no exposures, so no consuming service appears there; there is no retention rule, shared chunk or planted copy in either real dataset. The agent guard is advisory: it only helps if the agent calls it. "0 erasable paths" means the modeled plan is complete, not that data is gone. Statuses in the plan (proposed → acknowledged → verified) are a simulated workflow; production would need per-system deletion APIs and signed acknowledgements.

## Disclosure

- **Relate features used:** embedded Node API, WASM in the browser (transactions with rollback, PROFILE plans), the CLI, MCP server, single-file `.rl` store, uniqueness constraint, property indexes, full-text index with `SEARCH`, vector index with `SEARCH … VECTOR INDEX`, quantified path patterns, `EXISTS`/`COUNT` subqueries, `relate push --dry-run`, `relate extension init/check/install` and `relate run` (OpenLineage importer).
- **Third-party:** [React](https://react.dev) and [React Flow](https://reactflow.dev) (`@xyflow/react`), [dagre](https://github.com/dagrejs/dagre) for layout, [Vite](https://vite.dev), [fflate](https://github.com/101arrowz/fflate) to unzip the Synthea CSVs, the [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (`@modelcontextprotocol/sdk`) and [zod](https://zod.dev) for the agent guard, the [OpenLineage](https://openlineage.io) RunEvent format (spec only, no library) for the sample events, [dbt-labs/jaffle_shop_duckdb](https://github.com/dbt-labs/jaffle_shop_duckdb) (Apache-2.0) and [MarquezProject/marquez](https://github.com/MarquezProject/marquez) (Apache-2.0) as real metadata inputs (committed copies, see [SOURCES.md](data/samples/SOURCES.md); dbt-core and dbt-duckdb were used once to generate the manifest and are not dependencies), the [Synthea](https://synthea.mitre.org/) synthetic sample data (MITRE), ffmpeg for the GIF, Playwright for screenshots.
- **AI tools:** code and docs were written with help from an AI coding assistant (GitHub Copilot). The toy embedding is local code, not an AI model; the app calls no AI service.
## License

[MIT](LICENSE).
