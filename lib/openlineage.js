// Maps OpenLineage RunEvents (https://openlineage.io/spec) to rows for cypher/import_openlineage.cypher.
// Convention: a dataset's store is the host of its namespace (s3://note-archive -> note-archive) and its lineage
// id is the last segment of its name (notes/2026/note-43dbb5e5-1 -> note-43dbb5e5-1).
// ponytail: real catalogs need a mapping table from dataset names to lineage ids; this convention covers the samples.
import { readFileSync } from "node:fs";
import { lineageFacts, lineageToGraph, REAL_SOURCES } from "./dbt.js";
import { personalData } from "./personal-data.js";

const storeOf = (ds) => ds.namespace.replace(/^[a-z0-9+.-]+:\/\//i, "").split(/[/:]/)[0];
const idOf = (ds) => ds.name.split(/[/.]/).pop();

// Real emitters (Marquez, Airflow, Spark) send START and COMPLETE separately and often put the datasets only on START,
// so events are merged per run, and a run counts once it has a COMPLETE event.
export function runsFromEvents(events) {
  const runs = new Map();
  for (const e of events) {
    const run = runs.get(e.run.runId) ?? runs.set(e.run.runId, { runId: e.run.runId, job: e.job, complete: false, inputs: new Map(), outputs: new Map() }).get(e.run.runId);
    run.complete ||= (e.eventType ?? "COMPLETE") === "COMPLETE";
    for (const d of e.inputs ?? []) run.inputs.set(`${d.namespace}:${d.name}`, d);
    for (const d of e.outputs ?? []) run.outputs.set(`${d.namespace}:${d.name}`, d);
  }
  return [...runs.values()].filter((r) => r.complete).map((r) => ({ ...r, inputs: [...r.inputs.values()], outputs: [...r.outputs.values()] }));
}

export function rowsFromEvents(events) {
  return runsFromEvents(events).flatMap((r) =>
    r.inputs.flatMap((i) =>
      r.outputs.map((o) => ({
        input: idOf(i),
        inputStore: storeOf(i),
        output: idOf(o),
        store: storeOf(o),
        kind: storeOf(o) === "vector-index" ? "embedding" : "derived",
        job: `${r.job.namespace}/${r.job.name}`,
        runId: r.runId,
      }))
    )
  );
}

// RunEvents -> neutral lineage (see lib/dbt.js): datasets with schema-facet columns, input->output edges, and jobs that
// read datasets but write none (an emailer, a dashboard) as consumers.
export function openLineageLineage(events, project = "openlineage") {
  const runs = runsFromEvents(events);
  const found = new Map();
  runs.forEach((r) => [...r.inputs, ...r.outputs].forEach((d) => {
    const id = `${d.namespace}:${d.name}`;
    found.set(id, { ...found.get(id), ...d, facets: { ...found.get(id)?.facets, ...d.facets } }); // inputs often omit the facets the producing run carries
  }));
  const pairs = runs.flatMap((r) => r.inputs.flatMap((i) => r.outputs.map((o) => [`${i.namespace}:${i.name}`, `${o.namespace}:${o.name}`])));
  const edges = [...new Map(pairs.map((e) => [e.join("\n"), e])).values()];
  const produced = new Set(edges.map(([, to]) => to));
  const datasets = [...found].map(([id, d]) => {
    const table = d.name.split(".").pop();
    const columns = (d.facets?.schema?.fields ?? []).map((f) => {
      const col = { name: f.name, description: f.description ?? "", tags: f.tags ?? [], meta: {} };
      return { ...col, personal: personalData(col, table) };
    });
    return { id, name: d.name, type: "dataset", kind: produced.has(id) ? "model" : "source", materialized: "table", store: d.namespace, description: d.facets?.documentation?.description ?? "", columns };
  });
  const exposures = runs.filter((r) => r.inputs.length && !r.outputs.length).map((r) => ({
    id: `${r.job.namespace}:${r.job.name}`, name: r.job.name, type: "job", description: r.job.facets?.documentation?.description ?? "",
    dependsOn: r.inputs.map((i) => `${i.namespace}:${i.name}`),
  }));
  return { project, tool: "OpenLineage", adapter: "OpenLineage", datasets, edges, exposures };
}

// Marquez's own seed events (a food-delivery example, real RunEvents). One synthetic customer whose row sits in public.customers.
export function marquezGraph() {
  const events = JSON.parse(readFileSync(new URL("../data/samples/marquez/metadata.template.json", import.meta.url), "utf8"));
  const lineage = openLineageLineage(events, "food_delivery");
  const home = lineage.datasets.find((d) => d.name === "public.customers").id;
  const subjects = [{ key: "customer", title: "the synthetic customer", featured: true, identifiers: [],
    description: "One synthetic customer whose row sits in public.customers. Real lineage, no real person.", homes: [{ dataset: home, rows: 1 }] }];
  const src = REAL_SOURCES.marquez;
  return { ...lineageToGraph(lineage, subjects), lineage, events: events.length, runs: runsFromEvents(events).length,
    meta: { dataset: "marquez", ...lineageFacts(lineage), source: { repo: src.repo, commit: src.commit, license: src.license, file: src.file } } };
}
