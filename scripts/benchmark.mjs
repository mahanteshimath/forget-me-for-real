// Benchmarks the ranking on real published cases from phenopacket-store.
// Tunes minIc / wD on a fixed 1,000-case split, reports on the held-out rest.
// Usage: node scripts/benchmark.mjs [maxTestCases]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { unzipSync, strFromU8 } from "fflate";
import { open, CYPHER } from "../lib/graph.js";

const db = open();
const conn = db.connect();
// Connections on one store run statements concurrently (each on its own worker thread); gains flatten past ~4.
const pool = Array.from({ length: Math.min(6, Math.max(1, availableParallelism() - 2)) }, () => db.connect());
const maxTest = Number(process.argv[2]) || Infinity;
const sources = ["OMIM"];
const ALL = 1_000_000;

// Map retired HPO ids to their current term.
const canon = new Map(conn.query("MATCH (p:Phenotype) RETURN p.id AS id, p.alt_ids AS alt").rows.flatMap((r) => [[r.id, r.id], ...r.alt.map((a) => [a, r.id])]));
const diseases = new Set(conn.query("MATCH (d:Disease {source: 'OMIM'}) RETURN d.id AS id").rows.map((r) => r.id));

const cases = [];
for (const [name, bytes] of Object.entries(unzipSync(readFileSync("data/raw/all_phenopackets.zip")))) {
  if (!name.endsWith(".json")) continue;
  const p = JSON.parse(strFromU8(bytes));
  const target = p.interpretations?.[0]?.diagnosis?.disease?.id ?? p.diseases?.[0]?.term?.id;
  const present = [...new Set((p.phenotypicFeatures ?? []).filter((f) => !f.excluded).map((f) => canon.get(f.type.id)).filter(Boolean))];
  if (diseases.has(target) && present.length) cases.push({ id: p.id, target, present });
}

// Deterministic shuffle (mulberry32) so the split is reproducible.
let seed = 42;
const rand = () => ((seed = (seed + 0x6d2b79f5) | 0), (((seed ^ (seed >>> 15)) * (1 | seed)) >>> 0) / 2 ** 32);
for (let i = cases.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [cases[i], cases[j]] = [cases[j], cases[i]]; }
const tune = cases.slice(0, 1000), test = cases.slice(1000, 1000 + maxTest);
console.log(`cases ${cases.length} (tune ${tune.length}, test ${test.length}), diseases ${diseases.size}`);

// Rank of the target with ties shared (average position among equal scores); missing = last.
function rankOf(rows, target, score) {
  const t = rows.find((r) => r.id === target);
  if (!t) return diseases.size;
  const s = score(t);
  let above = 0, equal = 0;
  for (const r of rows) { const x = score(r); if (x > s) above++; else if (x === s) equal++; }
  return above + (equal + 1) / 2;
}
const summary = (ranks) => {
  const at = (k) => +(ranks.filter((r) => r <= k).length / ranks.length * 100).toFixed(1);
  const sorted = [...ranks].sort((a, b) => a - b);
  return { n: ranks.length, top1: at(1), top3: at(3), top10: at(10), top50: at(50), medianRank: sorted[Math.floor(sorted.length / 2)] };
};

const W = [0, 0.05, 0.1, 0.2, 0.3], CW = [0, 1];
const errors = [];
// grid: [{minIc, beta, fw}] passed to Cypher; wD and cw are applied in JS from the returned columns.
const key = (g, wD, cw) => `graph minIc=${g.minIc} beta=${g.beta} fw=${g.fw} wD=${wD} cw=${cw}`;
async function evaluate(set, grid) {
  const ranks = { exact: [] };
  let ms = 0, done = 0, next = 0;
  async function worker(c2) {
    while (next < set.length) {
      const c = set[next++];
      ranks.exact.push(rankOf((await c2.queryAsync(CYPHER.rankExact, { q: c.present, sources, limit: ALL })).rows, c.target, (r) => r.score));
      for (const g of grid) {
        const t = performance.now();
        let rows = [];
        try {
          rows = (await c2.queryAsync(CYPHER.rank, { ...g, q: c.present, absent: [], wD: 0, cw: 0, sources, limit: ALL, pool: ALL })).rows;
        } catch (e) {
          errors.push(`${c.id}: ${e.message.slice(0, 120)}`); // counted as a miss
        }
        ms += performance.now() - t;
        for (const wD of W) for (const cw of CW)
          (ranks[key(g, wD, cw)] ??= []).push(rankOf(rows, c.target, (r) => r.qSide + wD * r.dSide - (r.conflict ? cw : 0)));
      }
      if (++done % 500 === 0) console.log(`  ${done}/${set.length}`);
    }
  }
  await Promise.all(pool.map(worker));
  return { results: Object.fromEntries(Object.entries(ranks).map(([k, v]) => [k, summary(v)])), avgMs: Math.round(ms / set.length / grid.length) };
}

console.log(`tuning on ${pool.length} connections…`);
const tuned = await evaluate(tune, [0, 0.25, 0.5].flatMap((beta) => [0, 0.5].map((fw) => ({ minIc: 2, beta, fw }))));
const best = Object.entries(tuned.results).filter(([k]) => k !== "exact").sort((a, b) => b[1].top10 - a[1].top10 || b[1].top1 - a[1].top1)[0][0];
const [minIc, beta, fw, wD, cw] = [...best.matchAll(/=([\d.]+)/g)].map((m) => Number(m[1]));
console.table(Object.fromEntries([["exact", tuned.results.exact], ...Object.entries(tuned.results).filter(([k]) => k !== "exact").sort((a, b) => b[1].top10 - a[1].top10 || b[1].top1 - a[1].top1).slice(0, 12)]));
console.log("best on tune split:", best);

console.log("testing…");
const chosen = { minIc, beta, fw }, resnik = { minIc, beta: 1, fw: 0 };
const tested = await evaluate(test, beta === 1 && fw === 0 ? [chosen] : [chosen, resnik]);
const report = {
  date: new Date().toISOString().slice(0, 10),
  data: { hpo: "v2026-09-01", phenopacketStore: "0.1.27", cases: cases.length, rankedAgainst: `${diseases.size} OMIM diseases` },
  chosen: { minIc, beta, fw, wD, cw },
  tune: tuned.results,
  test: {
    exactMatchOnly: tested.results.exact,
    resnikStyle: tested.results[key(resnik, 0, 0)],
    ontologyGraph: tested.results[key(chosen, wD, cw)],
    avgQueryMs: tested.avgMs,
  },
  queryErrors: errors.length,
};
console.table({ "exact match (no ontology)": report.test.exactMatchOnly, "Resnik-style (siblings full credit)": report.test.resnikStyle, "ZebraTrail graph": report.test.ontologyGraph });
mkdirSync("bench", { recursive: true });
writeFileSync("bench/results.json", JSON.stringify(report, null, 2) + "\n");
console.log("wrote bench/results.json");
