import assert from "node:assert/strict";
import { after, test } from "node:test";
import { connectLineage, run } from "../lib/lineage.js";
import { buildNotice, groupRecipients } from "../lib/legal.js";
import { guardTools } from "../mcp/guard.mjs";

const conn = connectLineage();
after(() => conn.close?.());
const featured = "subject-43dbb5e5";

test("recipient_notices lists the payer that holds the subject's claims, with the path that proves it", () => {
  const groups = groupRecipients(run(conn, "recipient_notices", { subject: featured }).rows);
  assert.equal(groups.length, 1);
  assert.match(groups[0].recipient, /^Payer: /);
  assert.deepEqual(groups[0].objects[0].path.slice(0, 2), ["Rodney Hessel", "Claims (285)"]);
  assert.equal(guardTools(conn).erasure_plan({ subject: featured }).recipients.length, 1);
});

test("erasure_request gives one month from receipt, and nulls when no request is on file", () => {
  const [r] = run(conn, "erasure_request", { subject: featured }).rows;
  assert.deepEqual([r.receivedOn, r.dueOn, r.extendedDueOn], ["2026-12-01", "2027-01-01", "2027-03-01"]);
  assert.equal(typeof r.daysLeft, "number");
  const none = conn.query("MATCH (s:Subject) WHERE NOT EXISTS { (s)-[:REQUESTED]->() } RETURN s.id AS id LIMIT 1").rows[0].id;
  assert.equal(run(conn, "erasure_request", { subject: none }).rows[0].dueOn, null);
});

test("the notice names the recipient, the proof path and asks to restrict a retained record", () => {
  const [g] = groupRecipients(run(conn, "recipient_notices", { subject: featured }).rows);
  const [request] = run(conn, "erasure_request", { subject: featured }).rows;
  const text = buildNotice({ subject: { id: featured, title: "Rodney Hessel" }, request, recipient: g, today: "2026-12-11",
    actions: { [g.objects[0].id]: { action: "restrict", until: 2033, law: "Example organizational policy" } } });
  for (const part of [g.recipient, "Claims (285)", "->", "restrict processing", "until 2033", "2027-01-01", "GDPR Art. 19"]) assert.ok(text.includes(part), part);
});
