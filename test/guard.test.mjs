import assert from "node:assert/strict";
import { after, test } from "node:test";
import { connectLineage } from "../lib/lineage.js";
import { guardTools } from "../mcp/guard.mjs";

const conn = connectLineage();
const guard = guardTools(conn);
after(() => conn.close?.());

test("can_store denies a subject with a pending erasure request", () => {
  const r = guard.can_store({ subject: "subject-43dbb5e5", target_store: "vector-index" });
  assert.equal(r.decision, "deny");
  assert.deepEqual(r.path, ["subject-43dbb5e5", "request-43dbb5e5"]);
});

test("can_store allows a subject without a pending request, for a tracked store", () => {
  const subjects = conn.query("MATCH (s:Subject) WHERE NOT EXISTS { (s)-[:REQUESTED]->() } RETURN s.id AS id LIMIT 1").rows;
  const r = guard.can_store({ subject: subjects[0].id, target_store: "vector-index" });
  assert.equal(r.decision, "allow");
});

test("can_store denies an untracked store", () => {
  const subjects = conn.query("MATCH (s:Subject) WHERE NOT EXISTS { (s)-[:REQUESTED]->() } RETURN s.id AS id LIMIT 1").rows;
  assert.equal(guard.can_store({ subject: subjects[0].id, target_store: "shadow-bucket" }).decision, "deny");
});

test("erasure_plan includes suspected copies and who_holds reuses holders", () => {
  const plan = guard.erasure_plan({ subject: "subject-43dbb5e5" });
  assert(plan.steps.length > 0 && plan.suspectedCopies.length === 5);
  assert(guard.who_holds({ store: "vector-index" }).holders.some((h) => h.id === "subject-43dbb5e5"));
});
