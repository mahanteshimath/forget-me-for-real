import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Database } from "@relate/relate";
import { seed } from "../lib/shared.js";
import { run } from "../lib/lineage.js";
import { dbtLineage, jaffleGraph, lineageFacts, lineageToGraph } from "../lib/dbt.js";
import { openLineageLineage, marquezGraph, runsFromEvents } from "../lib/openlineage.js";
import { personalData } from "../lib/personal-data.js";

const scratch = (graph) => {
  const conn = Database.open(":memory:").connect();
  seed((q, p) => conn.query(q, p), graph);
  return conn;
};

test("jaffle_shop facts come straight from the committed manifest", () => {
  const { meta } = jaffleGraph(5);
  assert.deepEqual([meta.models, meta.tables, meta.views, meta.seeds, meta.exposures, meta.lineageEdges], [5, 2, 3, 3, 0, 8]);
  assert.ok(meta.personalColumns.includes("customers.first_name") && meta.personalColumns.includes("raw_customers.last_name"));
  assert.match(meta.source.commit, /^[0-9a-f]{40}$/);
});

test("a source-only delete leaves every downstream model of the featured customer behind", () => {
  const graph = jaffleGraph(5);
  const conn = scratch(graph);
  const subject = graph.entities.find((e) => e.featured).id;
  const reached = run(conn, "real_lineage_trace", { subject }).rows.map((r) => r.id);
  assert.equal(reached.length, 5);
  conn.query("MATCH (:Subject {id: $subject})-[:HAS_RECORD]->(r) DETACH DELETE r", { subject });
  assert.equal(conn.query("MATCH (n:Entity) WHERE n.id IN $ids RETURN count(n) AS n", { ids: reached }).rows[0].n, 5);
  run(conn, "simulate_erasure", { subject });
  assert.equal(run(conn, "verify", { subject }).rows[0].erasablePaths, 0);
});

test("exposures, sources and column tags map to consumers, records and personal data", () => {
  const manifest = {
    metadata: { project_name: "t", adapter_type: "duckdb" },
    nodes: { "model.t.a": { resource_type: "model", name: "a", database: "d", schema: "s", config: { materialized: "table" }, depends_on: { nodes: ["source.t.raw.a"] },
      columns: { email: { name: "email" }, x: { name: "x", tags: ["pii"] }, y: { name: "y" } } } },
    sources: { "source.t.raw.a": { resource_type: "source", source_name: "raw", name: "a", database: "d", schema: "raw", columns: {}, depends_on: {} } },
    exposures: { "exposure.t.dash": { name: "dash", type: "dashboard", depends_on: { nodes: ["model.t.a"] } } },
  };
  const lineage = dbtLineage(manifest);
  assert.deepEqual(lineageFacts(lineage).personalColumns.toSorted(), ["a.email", "a.x"]);
  const graph = lineageToGraph(lineage, [{ key: "s1", title: "S", description: "d", homes: [{ dataset: "source.t.raw.a", rows: 2 }] }]);
  assert.ok(graph.relations.some(([a, b, t]) => a === "a-s1" && b === "exposure-dash" && t === "CONSUMED_BY"));
  assert.ok(graph.relations.some(([a, b, t]) => a === "subject-s1" && b === "raw-a-s1" && t === "HAS_RECORD"));
});

test("a bare `name` column is personal only on a table about people", () => {
  assert.ok(personalData({ name: "name" }, "customers"));
  assert.equal(personalData({ name: "name" }, "menus"), null);
});

test("Marquez seed events: START and COMPLETE merge per run into real lineage", () => {
  const events = JSON.parse(readFileSync("data/samples/marquez/metadata.template.json", "utf8"));
  assert.equal(runsFromEvents(events).length, 13);
  const lineage = openLineageLineage(events, "food_delivery");
  assert.equal(lineage.edges.length, 13);
  assert.equal(lineage.exposures.length, 1);
  const { meta } = marquezGraph();
  assert.ok(meta.personalColumns.includes("public.customers.email"));
});
