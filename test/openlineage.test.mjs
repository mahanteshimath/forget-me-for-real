import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Database } from "@relate/relate";
import { seed } from "../lib/shared.js";
import { CYPHER, connectLineage, exportGraph, run } from "../lib/lineage.js";
import { rowsFromEvents } from "../lib/openlineage.js";

const SAMPLES = "data/samples/openlineage";
const code = (text) => text.split(/\r?\n/).filter((l) => !l.startsWith("//")).join("\n").trim();

test("the Relate extension carries the same write statement as cypher/import_openlineage.cypher", () => {
  const ts = readFileSync("extensions/openlineage-to-lineage/openlineage-to-lineage.ts", "utf8");
  assert.equal(code(ts.match(/const WRITE = `([\s\S]*?)`;/)[1]), code(CYPHER.import_openlineage));
});

test("sample RunEvents extend the featured subject's plan on a temp store", () => {
  const rows = rowsFromEvents(readdirSync(SAMPLES).map((f) => JSON.parse(readFileSync(join(SAMPLES, f), "utf8"))));
  const dir = mkdtempSync(join(tmpdir(), "forget-me-ol-test-"));
  const db = Database.open(join(dir, "t.rl"));
  const conn = db.connect();
  try {
    seed((q, p) => conn.query(q, p), exportGraph(connectLineage()));
    run(conn, "import_openlineage", { rows });
    const plan = run(conn, "deletion_order", { subject: "subject-43dbb5e5" }).rows.map((r) => r.id);
    for (const id of ["summary-emb-43dbb5e5", "readmit-train-43dbb5e5", "cost-mart-43dbb5e5"]) assert.ok(plan.includes(id), id);
    assert.equal(conn.query("MATCH (n:Embedding {id: 'summary-emb-43dbb5e5'}) RETURN count(n) AS n").rows[0].n, 1);
  } finally {
    conn.close?.();
    db.close?.();
    rmSync(dir, { recursive: true, force: true });
  }
});
