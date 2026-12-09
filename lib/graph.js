// Shared by the app, the benchmark and the agent docs: opens the store and runs the statements in cypher/.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Database } from "@relate/relate";

export const STORE = fileURLToPath(new URL("../data/hpo.rl", import.meta.url));
export const DEFAULTS = { minIc: 2, beta: 0.25, fw: 0, wD: 0.1, cw: 1, sources: ["OMIM", "ORPHA", "DECIPHER"] };

// Every statement lives in cypher/<name>.cypher, so agents and the relate CLI can run the same text.
const NAMES = ["search", "rank", "rank-exact", "explain", "missing", "next-question", "genes"];
export const CYPHER = Object.fromEntries(
  NAMES.map((n) => [n.replace(/-(\w)/g, (_, c) => c.toUpperCase()), readFileSync(new URL(`../cypher/${n}.cypher`, import.meta.url), "utf8")])
);

export function open(path = STORE) {
  return Database.open(path, { readOnly: true });
}

export function connect(path = STORE) {
  return open(path).connect();
}

// Full-text query: every word as a prefix, all words required ("seiz fev" -> "seiz* AND fev*").
export function toFulltext(text) {
  const words = text.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return words.map((w) => `${w}*`).join(" AND ");
}

// Turn the top scores into weights that sum to 1, for the next-question and gene queries.
export function weights(rows, k = 10) {
  const top = rows.slice(0, k);
  const max = top[0]?.score ?? 0;
  const e = top.map((r) => Math.exp(3 * (r.score - max)));
  const z = e.reduce((s, x) => s + x, 0) || 1;
  return top.map((r, i) => ({ id: r.id, w: e[i] / z }));
}

export function diagnose(conn, { present, absent = [], limit = 20, ...opts }) {
  const t = performance.now();
  const { minIc, beta, fw, wD, cw, sources } = { ...DEFAULTS, ...opts };
  const ranked = conn.query(CYPHER.rank, { q: present, absent, minIc, beta, fw, wD, cw, sources, limit, pool: 200 }).rows;
  const top = weights(ranked);
  const next = conn.query(CYPHER.nextQuestion, { top, asked: [...present, ...absent] }).rows;
  const genes = conn.query(CYPHER.genes, { top }).rows;
  return { ranked, top, next, genes, ms: Math.round(performance.now() - t) };
}
