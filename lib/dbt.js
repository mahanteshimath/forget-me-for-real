// Real lineage from a dbt manifest.json (+ optional catalog.json), mapped onto the app's graph model.
// Table-level edges are REAL (the manifest's depends_on); per-customer objects are a conservative expansion of them:
// if a customer has rows in a source and the manifest says a model reads that source, the model is assumed to hold their rows.
import { readFileSync } from "node:fs";
import { requestEntity } from "./legal.js";
import { personalData } from "./personal-data.js";

const SAMPLES = new URL("../data/samples/", import.meta.url);
const JAFFLE = new URL("dbt/jaffle_shop/", SAMPLES);
export const REAL_SOURCES = JSON.parse(readFileSync(new URL("real-sources.json", SAMPLES), "utf8"));

const SOURCE_TYPES = new Set(["seed", "source"]);
const MODEL_TYPES = new Set(["model", "snapshot"]);
const group = (rows, key) => rows.reduce((m, r) => m.set(r[key], [...(m.get(r[key]) ?? []), r]), new Map());
const unique = (xs) => [...new Set(xs)];

// manifest (+ catalog) -> neutral lineage: datasets, depends_on edges, exposures.
export function dbtLineage(manifest, catalog = {}) {
  const found = [
    ...Object.entries(manifest.nodes ?? {}).filter(([, n]) => SOURCE_TYPES.has(n.resource_type) || MODEL_TYPES.has(n.resource_type)),
    ...Object.entries(manifest.sources ?? {}),
  ];
  const datasets = found.map(([id, n]) => {
    const name = n.resource_type === "source" ? `${n.source_name}.${n.name}` : n.name;
    const known = catalog.nodes?.[id]?.columns ?? catalog.sources?.[id]?.columns ?? {};
    const declared = n.columns ?? {};
    const columns = unique([...Object.keys(declared), ...Object.keys(known)]).map((c) => {
      const col = { name: c, description: declared[c]?.description ?? "", tags: [...(declared[c]?.tags ?? []), ...(declared[c]?.config?.tags ?? [])], meta: declared[c]?.meta ?? {} };
      return { ...col, personal: personalData(col, n.name) };
    });
    return {
      id, name, type: n.resource_type, kind: MODEL_TYPES.has(n.resource_type) ? "model" : "source",
      materialized: n.config?.materialized ?? n.resource_type, store: `${n.database}.${n.schema}`, description: n.description ?? "", columns,
    };
  });
  const ids = new Set(datasets.map((d) => d.id));
  const edges = found.flatMap(([id, n]) => (n.depends_on?.nodes ?? []).filter((p) => ids.has(p)).map((p) => [p, id]));
  const exposures = Object.entries(manifest.exposures ?? {}).map(([id, x]) => ({
    id, name: x.name, type: x.type, description: x.description ?? "", dependsOn: (x.depends_on?.nodes ?? []).filter((p) => ids.has(p)),
  }));
  return { project: manifest.metadata?.project_name ?? "dbt", tool: "dbt", adapter: manifest.metadata?.adapter_type ?? "warehouse", datasets, edges, exposures };
}

// The personal-data columns, as "dataset.column" lists, split by how directly they identify a person.
export function personalColumns(lineage) {
  const hits = lineage.datasets.flatMap((d) => d.columns.filter((c) => c.personal).map((c) => ({ column: `${d.name}.${c.name}`, dataset: d.name, kind: c.personal.kind, why: c.personal.why })));
  return { direct: hits.filter((h) => h.kind === "direct"), linkable: hits.filter((h) => h.kind === "linkable") };
}

// Table-level facts straight from the manifest: nothing here depends on the customer expansion below.
export function lineageFacts(lineage) {
  const personal = personalColumns(lineage);
  return {
    project: lineage.project,
    models: lineage.datasets.filter((d) => d.kind === "model").length,
    tables: lineage.datasets.filter((d) => d.kind === "model" && d.materialized !== "view").length,
    views: lineage.datasets.filter((d) => d.materialized === "view").length,
    sourceTables: lineage.datasets.filter((d) => d.kind === "source").length,
    seeds: lineage.datasets.filter((d) => d.type === "seed").length,
    declaredSources: lineage.datasets.filter((d) => d.type === "source").length,
    exposures: lineage.exposures.length,
    lineageEdges: lineage.edges.length,
    placementEdges: lineage.datasets.length,
    directColumns: personal.direct.length,
    linkableColumns: personal.linkable.length,
    personalColumns: personal.direct.map((c) => c.column),
    linkableColumnNames: personal.linkable.map((c) => c.column),
  };
}

const slug = (s) => String(s).replace(/[^A-Za-z0-9_]+/g, "-");

// Expands table-level lineage into one object set per subject so the same Cypher (trace, plan, simulate, verify) runs unchanged.
// subjects: [{ key, title, description, homes: [{ dataset, rows }], identifiers?, featured?, requested? }]
export function lineageToGraph(lineage, subjects) {
  const byId = new Map(lineage.datasets.map((d) => [d.id, d]));
  const downstream = group(lineage.edges.map(([from, to]) => ({ from, to })), "from");
  const entities = [];
  const relations = [];
  const link = (a, b, t) => relations.push([a, b, t]);
  const stores = unique(lineage.datasets.map((d) => d.store));
  const storeId = (key) => `wh-${slug(key)}`;
  const names = (d) => d.columns.filter((c) => c.personal).map((c) => c.name);
  const personalText = (d) => (names(d).length ? `Personal-data columns: ${names(d).join(", ")}.` : "No personal-data column detected by name or tag.");

  for (const key of stores) {
    entities.push({ id: storeId(key), kind: "store", title: `${lineage.adapter} warehouse: ${key}`, system: `${lineage.tool} warehouse`, actionCode: "purge",
      action: lineage.tool === "dbt" ? "Verify the rows are gone after the next dbt run" : "Verify the rows are gone from the store", description: `Location ${key} of the ${lineage.tool} datasets in this project, as recorded in the metadata.` });
  }
  for (const x of lineage.exposures) {
    entities.push({ id: `exposure-${slug(x.name)}`, kind: "consumer", title: `${x.name} (${x.type})`, system: `${lineage.tool} ${x.type}`, actionCode: "verify",
      action: "Refresh or verify the downstream asset", description: x.description || `${lineage.tool} ${x.type} that reads these datasets.` });
  }

  for (const s of subjects) {
    entities.push({ id: `subject-${s.key}`, kind: "subject", title: s.title, system: "Customer privacy request", actionCode: "request",
      action: "Erasure / restriction request", description: s.description, identifiers: s.identifiers, text: `${s.title}. ${s.description}`, ...(s.featured ? { featured: true } : {}) });
    if (s.requested) {
      entities.push(requestEntity(s.key));
      link(`subject-${s.key}`, `request-${s.key}`, "REQUESTED");
    }
    const rows = new Map(s.homes.map((h) => [h.dataset, h.rows]));
    const reached = new Set(rows.keys());
    for (const id of reached) for (const { to } of downstream.get(id) ?? []) reached.add(to); // Set iteration visits additions
    const oid = (id) => `${slug(byId.get(id).name)}-${s.key}`;

    for (const id of reached) {
      const d = byId.get(id);
      const common = { dbtNode: id, ...(names(d).length ? { personalColumns: names(d) } : {}) };
      if (rows.has(id)) {
        entities.push({ id: oid(id), kind: "record", title: `${d.name} (${rows.get(id)} row${rows.get(id) === 1 ? "" : "s"})`, system: `${lineage.tool} ${d.type}: ${d.name}`,
          actionCode: "erase", action: "Delete this customer's rows from the source",
          description: `${rows.get(id)} row(s) for this customer in ${d.type} ${d.name} (${d.store}). ${personalText(d)}`, rows: rows.get(id), ...common });
        link(`subject-${s.key}`, oid(id), "HAS_RECORD");
      } else {
        const parents = lineage.edges.filter(([, to]) => to === id).map(([from]) => byId.get(from).name);
        const view = d.materialized === "view";
        entities.push({ id: oid(id), kind: "derived", title: `${d.name} (${d.materialized})`, system: `${lineage.tool} ${d.type}: ${d.name}`,
          actionCode: view ? "verify" : "purge",
          action: view ? "A view stores no rows: confirm it returns nothing for this customer" : "Delete this customer's rows, or rebuild the model after the sources are erased",
          description: `${d.materialized} ${d.name} in ${d.store}, built from ${parents.join(", ")} (${lineage.tool} lineage). ${personalText(d)}`, materialized: d.materialized, ...common });
      }
      link(oid(id), storeId(d.store), "STORED_IN");
    }
    for (const id of reached) {
      for (const { to } of downstream.get(id) ?? []) if (!rows.has(to)) link(oid(id), oid(to), "DERIVED_INTO");
    }
    for (const x of lineage.exposures) {
      for (const id of x.dependsOn) if (reached.has(id) && !rows.has(id)) link(oid(id), `exposure-${slug(x.name)}`, "CONSUMED_BY");
    }
  }
  return { entities, relations };
}

// The committed jaffle_shop graph in the same snapshot shape as exportGraph(); built from the manifest, so no store file is needed.
export function jaffleSnapshot() {
  const { entities, relations, meta } = jaffleGraph();
  return { store: "data/samples/dbt/jaffle_shop/manifest.json (graph built in memory)", nodes: entities.length, relationships: relations.length, entities, relations, meta };
}

const readSeed = (name) => {
  const [header, ...lines] = readFileSync(new URL(`seeds/${name}.csv`, JAFFLE), "utf8").trim().split(/\r?\n/).map((l) => l.split(","));
  return lines.map((cells) => Object.fromEntries(header.map((h, i) => [h, cells[i]])));
};

// The committed jaffle_shop sample: real manifest, real catalog, real seed rows (a public dbt-labs sample with synthetic customers).
// How a customer's rows sit in the seeds is read from the CSVs' own keys: orders.user_id -> customer, payments.order_id -> order.
// ponytail: that join is specific to this sample; another project needs its own mapping from subject to source rows.
export function jaffleGraph(count = Infinity) {
  const manifest = JSON.parse(readFileSync(new URL("manifest.json", JAFFLE), "utf8"));
  const catalog = JSON.parse(readFileSync(new URL("catalog.json", JAFFLE), "utf8"));
  const lineage = dbtLineage(manifest, catalog);
  const home = (name) => lineage.datasets.find((d) => d.name === name).id;
  const orders = group(readSeed("raw_orders"), "user_id");
  const payments = group(readSeed("raw_payments"), "order_id");
  const customers = readSeed("raw_customers").slice(0, count);
  const withData = customers.map((c) => {
    const mine = orders.get(c.id) ?? [];
    const paid = mine.flatMap((o) => payments.get(o.id) ?? []);
    return { c, mine, paid };
  });
  const featured = withData.find((x) => x.mine.length && x.paid.length)?.c.id ?? customers[0].id;
  const requested = new Set([featured, ...customers.filter((c) => c.id !== featured).slice(0, 2).map((c) => c.id)]);
  const subjects = withData.map(({ c, mine, paid }) => ({
    key: `c${c.id}`, title: `${c.first_name} ${c.last_name}`, featured: c.id === featured, requested: requested.has(c.id),
    description: `Customer ${c.id} in the jaffle_shop sample seeds: ${mine.length} order(s), ${paid.length} payment(s). Public dbt-labs sample data (synthetic customers).`,
    identifiers: [c.first_name, c.last_name],
    homes: [{ dataset: home("raw_customers"), rows: 1 }, ...(mine.length ? [{ dataset: home("raw_orders"), rows: mine.length }] : []), ...(paid.length ? [{ dataset: home("raw_payments"), rows: paid.length }] : [])],
  }));
  const graph = lineageToGraph(lineage, subjects);
  const src = REAL_SOURCES.jaffle_shop;
  const meta = {
    dataset: "jaffle", subjects: subjects.length, ...lineageFacts(lineage),
    source: { repo: src.repo, commit: src.commit, license: src.license, tool: src.dbt, commands: src.commands },
  };
  return { ...graph, lineage, meta };
}
