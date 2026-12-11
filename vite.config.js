import { mkdirSync, writeFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { connectLineage, exportGraph } from "./lib/lineage.js";
import { jaffleSnapshot } from "./lib/dbt.js";

// The browser runs Relate WASM itself; it only needs a graph snapshot to seed it. graph.json is read out of
// data/forget-me-demo.rl; graph-jaffle.json is built from the committed dbt manifest. Dev and preview serve them live;
// the build writes the same JSON for static hosting.
function graphSnapshot() {
  let conn;
  const snapshots = { "graph.json": () => exportGraph((conn ??= connectLineage())), "graph-jaffle.json": jaffleSnapshot };
  const handler = (req, res, next) => {
    const name = new URL(req.url, "http://x").pathname.slice(1);
    if (req.method !== "GET" || !snapshots[name]) return next();
    try {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(snapshots[name]()));
    } catch (e) {
      console.error("Reading the graph snapshot failed:", e);
      res.statusCode = 500;
      res.end(JSON.stringify({ error: e.message }));
    }
  };
  return {
    name: "relate-graph-snapshot",
    configureServer: (s) => void s.middlewares.use("/api", handler),
    configurePreviewServer: (s) => void s.middlewares.use("/api", handler),
    writeBundle({ dir }) {
      mkdirSync(`${dir}/api`, { recursive: true });
      for (const [name, build] of Object.entries(snapshots)) writeFileSync(`${dir}/api/${name}`, JSON.stringify(build()));
    },
  };
}

export default defineConfig({ plugins: [react(), graphSnapshot()] });
