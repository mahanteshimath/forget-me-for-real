import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { connect, CYPHER, DEFAULTS, diagnose, toFulltext } from "./lib/graph.js";

// The API runs inside the Vite process: Relate is embedded, so there is no database server to start.
function relateApi() {
  let conn;
  const ids = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && /^HP:\d{7}$/.test(x)).slice(0, 60) : []);
  const routes = {
    "GET /search": (_, url) => {
      const text = toFulltext(url.searchParams.get("text") ?? "");
      return text ? conn.query(CYPHER.search, { text }).rows : [];
    },
    "POST /diagnose": (b) => (ids(b.present).length ? diagnose(conn, { present: ids(b.present), absent: ids(b.absent) }) : { ranked: [], next: [], genes: [] }),
    "POST /explain": (b) => {
      const p = { q: ids(b.present), disease: String(b.disease ?? ""), minIc: DEFAULTS.minIc, beta: DEFAULTS.beta, fw: DEFAULTS.fw };
      return { paths: conn.query(CYPHER.explain, p).rows, missing: conn.query(CYPHER.missing, p).rows };
    },
    "GET /meta": () => ({
      counts: conn.query("MATCH (n) RETURN labels(n)[0] AS label, count(*) AS n").rows,
      benchmark: existsSync("bench/results.json") ? JSON.parse(readFileSync("bench/results.json", "utf8")) : null,
      cypher: CYPHER,
    }),
  };
  const handler = async (req, res, next) => {
    const url = new URL(req.url, "http://x");
    const route = routes[`${req.method} ${url.pathname}`];
    if (!route) return next();
    try {
      conn ??= connect(resolve("data/hpo.rl"));
      let body = "";
      for await (const chunk of req) body += chunk;
      const out = await route(body ? JSON.parse(body) : {}, url);
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(out));
    } catch (e) {
      res.statusCode = 500;
      res.end(JSON.stringify({ error: e.message }));
    }
  };
  return {
    name: "relate-api",
    configureServer: (s) => void s.middlewares.use("/api", handler),
    configurePreviewServer: (s) => void s.middlewares.use("/api", handler),
  };
}

export default defineConfig({ plugins: [react(), relateApi()] });
