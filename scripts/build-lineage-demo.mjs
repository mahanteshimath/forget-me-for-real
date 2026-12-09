import assert from "node:assert/strict";
import { buildLineageDemo, getLineage, getSubjects, syntheaLineage } from "../lib/lineage.js";

const seeded = syntheaLineage();
const conn = buildLineageDemo();
const subjects = getSubjects(conn);
assert.equal(subjects.length, 12, "the store should contain 12 Synthea subjects");
assert(subjects.some((s) => s.title === "Mahantesh Hiremath"), "the featured subject should be present");
assert.equal(new Set(seeded.entities.map((n) => n.id)).size, seeded.entities.length, "entity ids should be unique");

let nodes = 0;
for (const subject of subjects) {
  const graph = getLineage(conn, subject.id);
  const ids = new Set(graph.nodes.map((node) => node.id));
  assert(graph.nodes.filter((n) => n.kind === "subject").length === 1, `${subject.title} lineage must not leak other subjects`);
  assert(graph.nodes.some((n) => n.kind === "embedding"), "each subject should have note embeddings");
  assert(graph.nodes.some((n) => n.actionCode === "review"), "each subject should have a retention or model review");
  assert(graph.edges.every((e) => ids.has(e.from) && ids.has(e.to)), "every lineage edge should have reachable endpoints");
  nodes += graph.nodes.length;
}
console.log(`Lineage self-check passed: ${subjects.length} Synthea subjects, ${nodes} traced nodes.`);
