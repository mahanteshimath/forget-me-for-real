# Sources of the sample data

Nothing here is downloaded at run time. Each `fetch-*` script is explicit, and the files it writes are committed so the app, `npm run benchmark`, `npm test` and CI work offline.

## Synthea (synthetic patients)

| | |
| --- | --- |
| What | The public Synthea CSV sample, `synthea_sample_data_csv_latest.zip` |
| URL | https://synthetichealth.github.io/synthea-sample-data/downloads/latest/synthea_sample_data_csv_latest.zip |
| Script | `npm run fetch-data` (saved to `data/raw/`, gitignored) |
| License | Apache-2.0 (https://github.com/synthetichealth/synthea) |

### Synthea generator run (larger benchmark rows)

| | |
| --- | --- |
| Generator | `synthea-with-dependencies.jar`, release [v4.0.0](https://github.com/synthetichealth/synthea/releases/tag/v4.0.0) (2026-03-05), Apache-2.0, needs Java 17+ |
| Script | `node scripts/fetch-data.mjs --generate 1000` (jar saved to `data/raw/`, gitignored) |
| Command | `java -jar synthea-with-dependencies-v4.0.0.jar -s 42 -p 1000 -r 20261201 Massachusetts --exporter.csv.export=true --exporter.fhir.export=false ...` |
| Output | `data/raw/synthea_1000_csv.zip` (gitignored); seed 42 and the fixed reference date make it reproducible |
| Without Java | the script says so and keeps the public sample; the benchmark then keeps the previously measured large rows |

## dbt `jaffle_shop` (real dbt lineage)

| | |
| --- | --- |
| Project | [dbt-labs/jaffle_shop_duckdb](https://github.com/dbt-labs/jaffle_shop_duckdb), the classic jaffle_shop project with a DuckDB profile |
| Commit | `20cc904370818ceab08cf19f8fd196e9e81def88` (2026-09-28) |
| License | Apache-2.0 |
| Committed files | `data/samples/dbt/jaffle_shop/manifest.json`, `catalog.json`, `seeds/raw_{customers,orders,payments}.csv` |
| Script | `npm run fetch-real-lineage` (seeds only) or `node scripts/fetch-real-lineage.mjs --parse` (also regenerates the two JSON files) |
| Tools | dbt-core 1.12.8, dbt-duckdb 1.11.1 (Python 3.12) |

Commands the script runs in the downloaded project (the pins live in `data/samples/real-sources.json`):

```bash
dbt parse --profiles-dir .          # -> target/manifest.json, committed as manifest.json
dbt seed --profiles-dir .
dbt run --profiles-dir .
dbt docs generate --profiles-dir .  # -> target/catalog.json, committed as catalog.json
```

- `manifest.json` is the output of `dbt parse`, unedited except that dbt's absolute `root_path` (the machine path of the project) is replaced with `.`.
- `catalog.json` lists the real warehouse columns. The project's `schema.yml` declares only some columns, so the catalog is what shows that `raw_customers` and `stg_customers` hold `first_name` and `last_name`.
- The seed rows are the sample's own CSVs: 100 customers, 99 orders, 113 payments. The customers are synthetic names from a public sample.
- The project declares no exposures, so the dataset has no consuming service.

## Marquez seed events (real OpenLineage RunEvents)

| | |
| --- | --- |
| Project | [MarquezProject/marquez](https://github.com/MarquezProject/marquez) |
| Commit | `180f37b22387146187af1ef0279e3ee1d1ccd789` (2026-04-12) |
| License | Apache-2.0 |
| File | `docker/metadata.template.json` -> `data/samples/marquez/metadata.template.json`, unedited |
| Script | `npm run fetch-real-lineage` |

26 RunEvents (START and COMPLETE for 13 jobs of a food-delivery example). The event times are Marquez's `{{RUN_START_TIME}}`-style placeholders, which the importer ignores. The datasets sit on the START events.

## Written for this demo (synthetic)

- `data/samples/openlineage/*.json`: three small OpenLineage events that point at the Synthea demo graph.
- The pending erasure requests, the derived copies, stores, consumers and retention rules of the Synthea graph, and the 5 planted "orphan" objects.
