# Forget Me For Real

**A deletion request is a graph problem.** Forget Me For Real traces a subject's source records through derived AI data, storage systems, and downstream consumers, then produces a deletion plan with the paths behind it.

The demo is deliberately honest about its limits: it uses synthetic data, creates a **dry-run plan**, and does not connect to or delete anything from external systems. A lineage graph can only find copies represented in the graph; it cannot prove that uninstrumented systems or model weights no longer contain data.

## Run the demo

Requirements: Node.js 20.19+ (22 LTS recommended).

```powershell
npm install
npm run fetch-data   # downloads the public Synthea CSV sample (set NODE_OPTIONS=--use-system-ca behind a TLS-inspecting proxy)
npm run build-demo
npm run dev
```

Open the Vite URL (normally `http://localhost:5173`). Choose a Synthea patient, build the deletion plan, inspect the Relate lineage graph, and optionally export the plan as JSON.

`npm run build` also writes the query results to `dist/api/*.json`, so `dist` can be hosted statically (it is deployed to AWS Amplify as a manual zip deployment).

The persistent Relate store is committed at `data/forget-me-demo.rl` (single-file mode, ~250 KB), so judges can open it without rebuilding. `npm run build-demo` regenerates it. It is separate from the existing read-only HPO store at `data/hpo.rl`.

In the app, click any node in the lineage map to highlight everything upstream and downstream of it. The dark "Relate" card shows the store file, the number of paths matched, the query time, and the Cypher that ran.

## What the graph models

```mermaid
graph LR
  S["Subject"] -- HAS_RECORD --> R["Source record"]
  R -- DERIVED_INTO --> D["Redacted text / chunks"]
  D -- DERIVED_INTO --> E["Embeddings / agent memory"]
  E -- STORED_IN --> T["Vector or memory store"]
  E -- CONSUMED_BY --> C["Downstream service"]
```

The demo seeds 12 patients from the public [Synthea](https://synthea.mitre.org/) synthetic sample (MITRE) in `lib/lineage.js`. Source records (chart, problem list, medications, claims, labs, imaging) come from the Synthea rows; the derived AI artifacts (visit notes, embeddings, training rows, reminder profiles, claims-mart rows), stores, and consumers are modeled on a typical health system. One patient is renamed to the featured demo name. `cypher/lineage.cypher` traverses the graph from the selected subject over `HAS_RECORD`, `DERIVED_INTO`, `STORED_IN`, and `CONSUMED_BY` relationships. The interface turns each reachable entity into an action item: erase, purge or verify storage, manually review, or validate a consumer.

| Entity | Purpose |
| --- | --- |
| `Subject` | The person whose deletion request is being traced |
| `Record`, `Derived`, `Embedding` | Source and downstream data objects |
| `Store` | Database, archive, index, warehouse, or dataset |
| `Consumer` | Service that may retrieve or use the data |

The training example is intentionally marked for manual review: removing a training row does not automatically establish whether a model needs retraining or other remediation.

## Agent access with MCP

Build the demo store first, then start the Relate MCP server in read-only mode:

```powershell
npm run build-demo
relate serve --mcp stdio --database data/forget-me-demo.rl --read-only
```

The checked-in VS Code and Claude Code MCP configurations point at this generated store. Read `AGENTS.md` for the graph schema and example query.

## Data boundary

All records are Synthea synthetic patients; no real patient data is used. Apart from the one-time `fetch-data` download, no network service is contacted. The JSON manifest is a proposed action list, not proof of completion. To make this production-grade, a deployment would need complete lineage instrumentation, authenticated deletion APIs, per-system acknowledgements, retry/error tracking, and a defensible policy for backups and trained models.

## Existing HPO assets

The repository retains the earlier ZebraTrail HPO graph, Cypher statements, and data-building scripts. This app does not open or modify `data/hpo.rl`; its lineage database is separate.
