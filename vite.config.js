import { mkdirSync, writeFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { connectLineage, getLineage, getSubjects } from "./lib/lineage.js";

// Same URLs in dev (middleware) and on static hosting (JSON snapshots written at build).
function lineageApi() {
  let conn;
  const route = (pathname) => {
    if (pathname === "/subjects.json") return () => getSubjects(conn);
    const subject = pathname.match(/^\/lineage\/([^/]+)\.json$/)?.[1];
    if (subject === undefined) return null;
    return () => {
      const id = decodeURIComponent(subject);
      if (!getSubjects(conn).some((item) => item.id === id)) {
        return { status: 404, body: { error: "Unknown demo subject." } };
      }
      return getLineage(conn, id);
    };
  };
  const handler = (req, res, next) => {
    const url = new URL(req.url, "http://x");
    const run = req.method === "GET" && route(url.pathname);
    if (!run) return next();
    try {
      conn ??= connectLineage();
      const result = run();
      const status = result?.status ?? 200;
      const body = result?.body ?? result;
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(body));
    } catch (e) {
      console.error("Relate lineage API failed:", e);
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "The Relate lineage query failed." }));
    }
  };
  return {
    name: "relate-lineage-api",
    configureServer: (s) => void s.middlewares.use("/api", handler),
    configurePreviewServer: (s) => void s.middlewares.use("/api", handler),
    // ponytail: build-time snapshot of a fixed demo graph; needs a real server/Lambda if the graph becomes dynamic.
    writeBundle({ dir }) {
      conn ??= connectLineage();
      const subjects = getSubjects(conn);
      mkdirSync(`${dir}/api/lineage`, { recursive: true });
      writeFileSync(`${dir}/api/subjects.json`, JSON.stringify(subjects));
      for (const { id } of subjects) {
        writeFileSync(`${dir}/api/lineage/${encodeURIComponent(id)}.json`, JSON.stringify(getLineage(conn, id)));
      }
    },
  };
}

export default defineConfig({ plugins: [react(), lineageApi()] });
