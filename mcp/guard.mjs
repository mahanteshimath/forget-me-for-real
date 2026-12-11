// Erasure guard for AI agents: a small MCP server over the committed store, opened read-only.
// Every tool runs a named cypher/*.cypher file, the same ones the app, the CLI and the benchmark use.
// Run: npm run mcp:guard   (stdio transport; see .mcp.json / .vscode/mcp.json)
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { connectLineage, run } from "../lib/lineage.js";

// Plain handlers, exported so test/guard.test.mjs can call them without a transport.
export function guardTools(conn) {
  return {
    can_store({ subject, target_store }) {
      const [row] = run(conn, "can_store", { subject, store: target_store }).rows;
      return row ?? { subject, store: target_store, decision: "deny", reason: `Unknown subject ${subject}: not in the lineage graph.`, path: [] };
    },
    erasure_plan({ subject }) {
      return {
        subject,
        execution: "proposed plan only; nothing is deleted",
        steps: run(conn, "deletion_order", { subject }).rows,
        suspectedCopies: run(conn, "suspected_copies", { subject }).rows.map(({ id, title, stores, matched, reason }) =>
          ({ id, title, stores, matched, reason, action: "Investigate and link or purge" })),
        recipients: run(conn, "recipient_notices", { subject }).rows,
      };
    },
    who_holds({ store }) {
      return { store, holders: run(conn, "holders", { store }).rows };
    },
  };
}

const TOOLS = {
  can_store: ["Check before an agent writes a subject's data to a store. Denies while an erasure request is pending or if the store is untracked.",
    { subject: z.string().describe('Subject id, e.g. "subject-43dbb5e5"'), target_store: z.string().describe('Store id, e.g. "vector-index"') }],
  erasure_plan: ["Ordered, proposed erasure plan for a subject (deletion_order), suspected copies with no lineage (suspected_copies) and the third-party recipients to notify under GDPR Art. 19 (recipient_notices).",
    { subject: z.string().describe("Subject id") }],
  who_holds: ["Which subjects a store still holds data for (holders).", { store: z.string().describe('Store id, e.g. "vector-index"') }],
};

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const tools = guardTools(connectLineage());
  const server = new McpServer({ name: "forget-me-guard", version: "0.1.0" });
  for (const [name, [description, inputSchema]] of Object.entries(TOOLS)) {
    server.registerTool(name, { description, inputSchema, annotations: { readOnlyHint: true } }, async (args) => ({
      content: [{ type: "text", text: JSON.stringify(tools[name](args), null, 2) }],
    }));
  }
  await server.connect(new StdioServerTransport());
}
