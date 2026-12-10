# openlineage-to-lineage

A Relate extension that reads [OpenLineage](https://openlineage.io) RunEvent JSON (a file or a folder of `*.json`) and writes each job's input → output pair as `(input)-[:DERIVED_INTO]->(output)-[:STORED_IN]->(store)`. It was scaffolded with `relate extension init openlineage-to-lineage --lang ts`; only `walk()` and the write statement are ours. The statement must stay identical to [`cypher/import_openlineage.cypher`](../../cypher/import_openlineage.cypher), and `test/openlineage.test.mjs` fails if the two drift.

Mapping: a dataset's store is the host of its namespace (`s3://note-archive` → `note-archive`) and its lineage id is the last segment of its name (`notes/2026/note-43dbb5e5-1` → `note-43dbb5e5-1`). Outputs in `vector-index` become `:Embedding`, everything else `:Derived`. Only `COMPLETE` events are read.

## Run it

```bash
npm run extension:install      # from the repo root: relate extension check + install (handles Windows)
relate run openlineage-to-lineage data/samples/openlineage -d ./my-lineage.rl
```

Run it against a store you own, never `data/forget-me-demo.rl`. On macOS/Linux `relate extension install openlineage-to-lineage --from .` also works directly (Node 22.18+ strips the types). Relate 1.6.0 cannot start a `.ts` file on Windows, so the install script generates a `.cmd` that is also the type-stripped JavaScript.
