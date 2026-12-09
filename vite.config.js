import { mkdirSync, writeFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { connectLineage, exportGraph } from "./lib/lineage.js";

// The browser runs Relate WASM itself; it only needs the graph read out of data/forget-me-demo.rl.
// Dev and preview serve it live from the store; the build writes the same JSON for static hosting.
function graphSnapshot() {
  let conn;
  const snapshot = () => JSON.stringify(exportGraph((conn ??= connectLineage())));
  const handler = (req, res, next) => {
    if (req.method !== "GET" || new URL(req.url, "http://x").pathname !== "/graph.json") return next();
    try {
      res.setHeader("Content-Type", "application/json");
      res.end(snapshot());
    } catch (e) {
      console.error("Reading the Relate store failed:", e);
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
      writeFileSync(`${dir}/api/graph.json`, snapshot());
    },
  };
}

export default defineConfig({ plugins: [react(), graphSnapshot()] });
