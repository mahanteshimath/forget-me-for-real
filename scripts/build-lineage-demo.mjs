import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Database } from "@relate/relate";
import { seed } from "../lib/shared.js";
import { buildLineageDemo, getLineage, getSubjects, run, syntheaLineage } from "../lib/lineage.js";

const seeded = syntheaLineage();
assert.equal(new Set(seeded.entities.map((n) => n.id)).size, seeded.entities.length, "entity ids should be unique");
const conn = buildLineageDemo();
const subjects = getSubjects(conn);
const expected = seeded.entities.filter((n) => n.kind === "subject").length;
assert.equal(subjects.length, expected, `the store should contain ${expected} Synthea subjects`);
const featured = subjects.find((s) => s.featured);
assert(featured, "one subject should be featured");

let nodes = 0;
for (const subject of subjects) {
  const graph = getLineage(conn, subject.id);
  const ids = new Set(graph.nodes.map((node) => node.id));
  assert.equal(graph.nodes.filter((n) => n.kind === "subject").length, 1, `${subject.title} lineage must not leak other subjects`);
  assert(graph.nodes.some((n) => n.kind === "embedding"), "each subject should have note embeddings");
  assert(graph.edges.every((e) => ids.has(e.from) && ids.has(e.to)), "every lineage edge should have reachable endpoints");
  assert(run(conn, "retention_blocks", { subject: subject.id }).rows.length > 0, `${subject.title} should have retention blocks`);
  nodes += graph.nodes.length;
}

const shared = run(conn, "shared_chunks", { subject: featured.id }).rows;
assert(shared.length > 0 && shared.every((r) => r.otherId !== featured.id), "the featured subject should share a chunk with another subject");
assert(run(conn, "blind_spots", { subject: featured.id }).rows.length > 0, "blind spots should be reported");
const blast = run(conn, "blast_radius", { node: "vector-index" }).rows.map((r) => r.id);
assert(blast.includes("clinical-copilot"), "a store's blast radius should include the services that read it");
assert(run(conn, "holders", { store: "vector-index" }).rows.length === expected, "the vector index should hold every subject");
assert(run(conn, "search", { text: "embedding" }).rows.length > 0, "full-text search should find matches");
const planted = seeded.entities.filter((n) => n.planted).map((n) => n.id).toSorted();
const suspected = run(conn, "suspected_copies", { subject: featured.id }).rows;
assert.deepEqual(suspected.map((r) => r.id).toSorted(), planted, "suspected_copies should find exactly the planted unmodeled copies");
assert(suspected.every((r) => r.storeIds.length && r.reason), "each suspected copy should name its store and a reason");
const order = run(conn, "deletion_order", { subject: featured.id }).rows;
assert.deepEqual(order.map((r) => r.phase), order.map((r) => r.phase).toSorted(), "deletion order should be sorted by phase");

// Simulate the erasure on a throwaway copy, never on the committed store.
const dir = mkdtempSync(join(tmpdir(), "forget-me-"));
try {
  const copy = Database.open(join(dir, "copy.rl")).connect();
  seed((q, p) => copy.query(q, p), seeded);
  run(copy, "simulate_erasure", { subject: featured.id });
  const [after] = run(copy, "verify", { subject: featured.id }).rows;
  assert.equal(after.erasablePaths, 0, "no erasable path should remain after the simulated erasure");
  assert(after.restrictedPaths > 0, "retained records should remain under restriction");
  const others = run(copy, "shared_chunks", { subject: shared[0].otherId }).rows;
  assert(others.length === 0, "the other subject keeps the shared chunk, now without our note");
  assert(run(copy, "trace", { subject: shared[0].otherId }).rows.some((r) => r.pathNodes.at(-1).id === shared[0].id), "the other subject's chunk should survive");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`Lineage self-check passed: ${subjects.length} Synthea subjects, ${nodes} traced nodes, featured ${featured.title}.`);
