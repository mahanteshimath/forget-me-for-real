# 🦓 ZebraTrail

**Follow the graph from a patient's findings to the rare diseases that explain them — with the path behind every match.**

ZebraTrail ranks 12,865 rare diseases against a patient's clinical findings by walking the Human Phenotype Ontology in an embedded [Relate](https://relatedb.ai) graph. Every suggestion comes with its receipt: the exact graph path that links each finding to the disease, the one question that best separates the top candidates, and the genes to test next.

> *"When you hear hoofbeats, think horses, not zebras."* Rare-disease patients are the zebras: on average they wait about five years for a diagnosis. ZebraTrail helps you think of the zebras.

![ZebraTrail screenshot](docs/screenshot.png)

## Use case

A clinician or genetic counselor has a patient with a handful of findings — tall stature, long fingers, a dislocated lens — and needs a differential diagnosis and a gene panel. Free-text search and flat lookups fail here because findings are recorded at different levels of detail: the patient chart says *focal motor seizure*, the disease record says *Seizure*. The answer lives in the **relationships**:

| Relationship | Why it matters |
| --- | --- |
| `Phenotype -[:IS_A]-> Phenotype` | A *focal motor seizure* **is a** *Seizure*: findings match across levels of detail |
| `Disease -[:HAS_PHENOTYPE {frequency}]-> Phenotype` | What each disease shows, and how often |
| `Disease -[:EXCLUDES]-> Phenotype` | What a disease is known **not** to show: familial ectopia lentis has no aortic root aneurysm, which separates it from Marfan syndrome |
| `Gene -[:ASSOCIATED_WITH]-> Disease` | Which genes to sequence for the top candidates |

**Who benefits:** clinical geneticists, genetic counselors and residents building a differential; rare-disease researchers; and AI agents that need grounded, citable answers instead of guesses.

## Results on real patients

Benchmarked on **{{N}} held-out published cases** from [phenopacket-store](https://github.com/monarch-initiative/phenopacket-store) (each a real patient with a confirmed diagnosis, from the literature), ranking the correct disease among **8,463 OMIM diseases** using only the patient's findings:

| Method | Top-1 | Top-3 | Top-10 |
| --- | --- | --- | --- |
| Exact term matching (no graph) | {{E1}}% | {{E3}}% | {{E10}}% |
| Resnik-style ontology similarity | {{R1}}% | {{R3}}% | {{R10}}% |
| **ZebraTrail (Relate graph)** | **{{Z1}}%** | **{{Z3}}%** | **{{Z10}}%** |

Settings were tuned on a separate, fixed 1,000-case split and then frozen; the numbers above come from the other cases only. Full results: [bench/results.json](bench/results.json). Reproduce with `npm run fetch-data && npm run benchmark`.

## How it uses Relate

- **Mode: single file** — [`data/hpo.rl`](data/hpo.rl) (6.8 MB).
- **Why this mode:** the whole knowledge graph ships *inside the repo* as one file that the app, the CLI and an MCP server all open read-only, with no database server and no signup. Judges and users get the exact graph we benchmarked, and an agent can't modify it.
- **What the graph models:** 19,894 phenotypes, 12,865 diseases (OMIM, Orphanet, DECIPHER) and 5,274 genes, joined by 24,436 `IS_A`, 264,562 `HAS_PHENOTYPE`, 3,741 `EXCLUDES` and 12,658 `ASSOCIATED_WITH` relationships.

```mermaid
graph LR
  Q["Patient finding<br/>Focal motor seizure"] -- IS_A --> S["Seizure"]
  A["Focal hemiclonic seizure"] -- IS_A --> C["Focal clonic seizure"] -- IS_A --> Q
  D["Disease<br/>Dravet syndrome (OMIM:607208)"] -- HAS_PHENOTYPE --> A
  G["Gene<br/>SCN1A"] -- ASSOCIATED_WITH --> D
  F["Disease<br/>Familial ectopia lentis"] -- EXCLUDES --> X["Aortic root aneurysm"]
```

Dravet syndrome is annotated with *focal hemiclonic seizure*; the graph knows that is a kind of *focal motor seizure*, so a patient charted with the broader finding still matches, and the path is the explanation.

Relate features used:

| Feature | Where |
| --- | --- |
| Variable-length traversal (`-[:IS_A*0..]->`) up and down the ontology DAG | [`cypher/rank.cypher`](cypher/rank.cypher), [`cypher/explain.cypher`](cypher/explain.cypher) |
| `CALL` subqueries with `UNION`, `OPTIONAL CALL`, `EXISTS { }` | ranking, absent-finding penalty, contradiction check |
| Path values (`nodes(up)`, `reverse(nodes(down))`) returned as the explanation | [`cypher/explain.cypher`](cypher/explain.cypher) |
| Full-text index with BM25 and prefix wildcards over names + synonyms | [`cypher/search.cypher`](cypher/search.cypher) |
| Unique constraints, range indexes | [`scripts/build-graph.mjs`](scripts/build-graph.mjs) |
| Embedded Node.js client, read-only opens, `queryAsync` on parallel connections | [`lib/graph.js`](lib/graph.js), [`scripts/benchmark.mjs`](scripts/benchmark.mjs) |
| `relate clone` to compact the store (60 MB → 6.8 MB) | [`scripts/build-graph.mjs`](scripts/build-graph.mjs) |
| `relate serve --mcp stdio --read-only` for agents | [`.vscode/mcp.json`](.vscode/mcp.json), [`.mcp.json`](.mcp.json) |

## How the ranking works

For each patient finding *q*, [`cypher/rank.cypher`](cypher/rank.cypher) walks **up** `IS_A` to every ancestor *t*, then **down** to every term *a* a disease is annotated with, and credits the disease with the best shared ancestor:

- **Consistent match** — the disease is annotated with *q*, an ancestor of *q*, or a subtype of *q* → full credit: the information content of the shared term (rarer findings count more).
- **Sibling match** — *q* and *a* only share a parent (lens dislocation vs cataract) → partial credit (β = 0.25). Plain Resnik similarity gives siblings full credit, which is the main reason it loses to exact matching on real patients.
- **Contradiction** — the disease `EXCLUDES` the finding or its ancestor → penalty.
- **Absent findings** — what the patient does *not* have lowers diseases that usually show it.

Then [`cypher/next-question.cypher`](cypher/next-question.cypher) picks the finding that splits the top candidates closest to 50/50 (the question a geneticist would ask next — for the Marfan example it's *dural ectasia*), and [`cypher/genes.cypher`](cypher/genes.cypher) turns the top candidates into a weighted gene panel.

## Setup and run

Prerequisites: **Node.js 20.19+** (22 LTS recommended). The [relate CLI](https://relatedb.ai/docs/get-started/install/) is optional: you need it only for the MCP server, the CLI examples and to rebuild the store.

```bash
git clone https://github.com/mahanteshimath/neo4J-relatedb.git zebratrail
cd zebratrail
npm install
npm run dev          # http://localhost:5173
```

Click **Try an example**, or type findings (`long fing…`, `seiz…`). Answer the *best next question* with Yes/No and watch the ranking update; click any disease to see its graph path.

### Ask the graph from the terminal

The app's Cypher runs unchanged in the relate CLI (bash shown; in PowerShell pipe the file instead: `Get-Content cypher/rank.cypher -Raw | relate query ...`):

```bash
relate --database data/hpo.rl --read-only "MATCH (d:Disease {id: 'OMIM:154700'})-[:HAS_PHENOTYPE]->(p) RETURN p.name LIMIT 10"

relate query --database data/hpo.rl --read-only --markdown \
  --param 'q=["HP:0001166","HP:0001083","HP:0002616","HP:0000098","HP:0000767"]' --param 'absent=[]' \
  --param minIc=2 --param beta=0.25 --param fw=0 --param wD=0.1 --param cw=1 \
  --param 'sources=["OMIM","ORPHA","DECIPHER"]' --param pool=200 --param limit=10 < cypher/rank.cypher
```

### Ask the graph from an agent (MCP)

[`.vscode/mcp.json`](.vscode/mcp.json) (VS Code / GitHub Copilot) and [`.mcp.json`](.mcp.json) (Claude Code) start `relate serve --mcp stdio --database data/hpo.rl --read-only`. The agent gets `get_schema` and `read_cypher`; [`AGENTS.md`](AGENTS.md) tells it the graph model and which statement in [`cypher/`](cypher) answers which question. Try: *"A child has febrile seizures, ataxia and developmental delay. Rank the likely diseases, explain the top one with graph paths, and suggest genes."*

### Rebuild the store and the benchmark

```bash
npm run fetch-data     # pinned HPO v2026-09-01 + phenopacket-store 0.1.27 into data/raw (gitignored)
npm run build-graph    # ~25 s: parse, compute information content, import, compact with `relate clone`
npm run benchmark      # tune on 1,000 cases, test on the rest; writes bench/results.json
```

## Where the data lives

- **[`data/hpo.rl`](data/hpo.rl)** — the persistent Relate store (single file). Inspect it with `relate info --database data/hpo.rl` or open it in the relate shell: `relate --database data/hpo.rl --read-only`.
- [`cypher/`](cypher) — every statement the app runs.
- [`bench/results.json`](bench/results.json) — benchmark results.

## Data sources and licenses

- [Human Phenotype Ontology](https://hpo.jax.org) and HPO annotations, release v2026-09-01 — see the [HPO license](https://hpo.jax.org/license). This project uses the HPO unchanged and cites: Gargano et al., *The Human Phenotype Ontology in 2024*, Nucleic Acids Research.
- Gene–disease links: `genes_to_disease.txt` from the same HPO release (sourced from OMIM/Orphanet via NCBI MedGen).
- [phenopacket-store](https://github.com/monarch-initiative/phenopacket-store) 0.1.27 (CC BY 4.0), used only for the benchmark.

**ZebraTrail is a research and education tool, not a medical device, and not medical advice.**
