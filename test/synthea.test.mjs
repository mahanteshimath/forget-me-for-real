import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { SYNTHEA_ZIP, syntheaLineage } from "../lib/lineage.js";

const skip = !existsSync(SYNTHEA_ZIP) && "run `npm run fetch-data` first";

test("the committed-store build plants five orphans for the featured subject only", { skip }, () => {
  const planted = syntheaLineage(SYNTHEA_ZIP, 12).entities.filter((e) => e.planted);
  assert.equal(planted.length, 5);
  assert.ok(planted.every((e) => e.owner === undefined));
});

test("plant: all gives every subject its own five orphans, tagged with the owner (precision test only)", { skip }, () => {
  const { entities } = syntheaLineage(SYNTHEA_ZIP, 12, { plant: "all" });
  const planted = entities.filter((e) => e.planted);
  assert.equal(planted.length, 12 * 5);
  assert.equal(new Set(planted.map((e) => e.id)).size, planted.length);
  const subjects = new Set(entities.filter((e) => e.kind === "subject").map((e) => e.id));
  assert.ok(planted.every((e) => subjects.has(e.owner)));
});
