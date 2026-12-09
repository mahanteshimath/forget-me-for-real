# Agent guide: ZebraTrail graph

`data/hpo.rl` is a read-only Relate store of the Human Phenotype Ontology, rare diseases and genes.
Query it with the `zebratrail` MCP server (`.vscode/mcp.json`, `.mcp.json`) or the CLI:
`relate --database data/hpo.rl --read-only --mode envelope "<cypher>"`. Never open it for writing.

## Graph model

| Pattern | Meaning |
| --- | --- |
| `(:Phenotype {id, name, synonyms, definition, ic, diseases})` | HPO term. `ic` = information content (rarer = higher); `diseases` = how many diseases carry it or a subtype |
| `(:Phenotype)-[:IS_A]->(:Phenotype)` | Child is a more specific kind of parent (a DAG, several parents allowed) |
| `(:Disease {id, name, source, inheritance, phenotypes})` | OMIM / ORPHA / DECIPHER disease; `phenotypes` = number of annotations |
| `(:Disease)-[:HAS_PHENOTYPE {frequency}]->(:Phenotype)` | Disease shows the finding; `frequency` 0..1 or null when unknown |
| `(:Disease)-[:EXCLUDES]->(:Phenotype)` | Disease is known NOT to show the finding |
| `(:Gene {id, symbol})-[:ASSOCIATED_WITH {type}]->(:Disease)` | Gene linked to the disease (`MENDELIAN`, ...) |

Ids: `HP:0001250`, `OMIM:154700`, `ORPHA:558`, `NCBIGene:2200`.

## Tasks

Run the statements in `cypher/` with `read_cypher`; each file lists its parameters in its header.

1. **Find HPO ids for symptoms** — `cypher/search.cypher` with `text` like `"seiz* AND fev*"`.
2. **Rank diseases** — `cypher/rank.cypher` with
   `{q: [...ids], absent: [], minIc: 2, beta: 0.25, fw: 0, wD: 0.1, cw: 1, sources: ["OMIM","ORPHA","DECIPHER"], pool: 200, limit: 10}`.
3. **Explain one candidate** — `cypher/explain.cypher` with `{q, disease, minIc: 2, beta: 0.25, fw: 0}`; cite the `up`/`down` paths as evidence.
4. **Ask the next question** — `cypher/next-question.cypher` with `top` = `[{id, w}]` from step 2 (weights sum to 1).
5. **Gene panel** — `cypher/genes.cypher` with the same `top`.

Always cite the graph path behind a claim. This is a research and education aid, not medical advice.
