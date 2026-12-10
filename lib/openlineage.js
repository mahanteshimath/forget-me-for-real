// Maps OpenLineage RunEvents (https://openlineage.io/spec) to rows for cypher/import_openlineage.cypher.
// Convention: a dataset's store is the host of its namespace (s3://note-archive -> note-archive) and its lineage
// id is the last segment of its name (notes/2026/note-43dbb5e5-1 -> note-43dbb5e5-1).
// ponytail: real catalogs need a mapping table from dataset names to lineage ids; this convention covers the samples.
const storeOf = (ds) => ds.namespace.replace(/^[a-z0-9+.-]+:\/\//i, "").split(/[/:]/)[0];
const idOf = (ds) => ds.name.split(/[/.]/).pop();

export function rowsFromEvents(events) {
  return events
    .filter((e) => (e.eventType ?? "COMPLETE") === "COMPLETE")
    .flatMap((e) =>
      (e.inputs ?? []).flatMap((i) =>
        (e.outputs ?? []).map((o) => ({
          input: idOf(i),
          inputStore: storeOf(i),
          output: idOf(o),
          store: storeOf(o),
          kind: storeOf(o) === "vector-index" ? "embedding" : "derived",
          job: `${e.job.namespace}/${e.job.name}`,
          runId: e.run.runId,
        }))
      )
    );
}
