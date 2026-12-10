#!/usr/bin/env node
/**
 * openlineage-to-lineage — a Relate extension (MCP stdio client).
 *
 * Scaffolded by `relate extension init openlineage-to-lineage`. The package is
 * `extension.json` (the manifest the host parses — mount name, MCP revision,
 * flag table, commit policy) plus this executable (the file the host
 * spawns); `README.md` is the quickstart and is not part of the install.
 *
 * Glue: the transport contract lives in docs/api/extensions/spec.md, "The Transport contract". The line reader and
 * the minimal client below are generated inline — no published client
 * dependency to install or manage: re-scaffold with `relate extension
 * init` or copy that section when the contract changes. No imports either:
 * after Node's type strip this file is plain CommonJS-compatible JavaScript,
 * so `node` runs it as it is (Node 22.18+ strips the types).
 *
 * Edit `walk()`; everything above it is the generated glue.
 */

type Json = Record<string, unknown>;

/** The MCP revision this package speaks — the manifest's `protocol`. */
const PROTOCOL_VERSION = "2025-06-18";
const NAME = "openlineage-to-lineage";
const VERSION = "0.1.0";

/** A JSON-RPC 2.0 message, the fields the client reads. */
interface RpcMessage {
  id?: number;
  result?: Json;
  error?: { code: number; message: string };
}

/** The host's messages, one JSON line each, read from the process's stdin. */
class Lines {
  private buffer = "";
  private queue: string[] = [];
  private waiters: ((line: string) => void)[] = [];

  constructor() {
    process.stdin.on("data", (chunk: Buffer) => {
      this.buffer += chunk.toString("utf8");
      for (let at = this.buffer.indexOf("\n"); at >= 0; at = this.buffer.indexOf("\n")) {
        const line = this.buffer.slice(0, at);
        this.buffer = this.buffer.slice(at + 1);
        const waiter = this.waiters.shift();
        if (waiter !== undefined) waiter(line);
        else this.queue.push(line);
      }
    });
    process.stdin.resume();
  }

  next(): Promise<string> {
    const queued = this.queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve) => this.waiters.push(resolve));
  }
}

/**
 * The minimal MCP client: one JSON-RPC line per message, ids echoed. The
 * host is the MCP server — it alone owns the store — so every call below is
 * a `tools/call` on its five-tool table. The handshake publishes the mount's
 * caps and the store's capacity; both stay on the client after `start()`.
 */
class Client {
  private lines = new Lines();
  private nextId = 0;
  caps: Json = {};
  capacity: Json = {};

  private send(message: Json): void {
    process.stdout.write(JSON.stringify(message) + "\n");
  }

  private async request(method: string, params: Json): Promise<Json> {
    const id = ++this.nextId;
    this.send({ jsonrpc: "2.0", id, method, params });
    for (;;) {
      const message = JSON.parse(await this.lines.next()) as RpcMessage;
      if (message.id !== id) continue; // a notification, or an answer nobody asked for
      if (message.error !== undefined) {
        throw new Error(`${method} refused: ${JSON.stringify(message.error)}`);
      }
      return message.result ?? {};
    }
  }

  /** Read the envelope, run the initialize handshake, confirm it. */
  async start(): Promise<Json> {
    const envelope = JSON.parse(await this.lines.next()) as Json;
    const result = await this.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: NAME, version: VERSION },
    });
    if (result.protocolVersion !== PROTOCOL_VERSION) {
      throw new Error(`the host speaks ${String(result.protocolVersion)}, not ${PROTOCOL_VERSION}`);
    }
    this.caps = (result.caps ?? {}) as Json;
    this.capacity = (result.capacity ?? {}) as Json;
    this.send({ jsonrpc: "2.0", method: "notifications/initialized" });
    return envelope;
  }

  /** One `tools/call`; returns the tool's JSON result. */
  async call(tool: string, args: Json): Promise<Json> {
    const result = await this.request("tools/call", { name: tool, arguments: args });
    const blocks = (result.content ?? []) as { type: string; text?: string }[];
    for (const block of blocks) {
      if (block.type === "text" && block.text !== undefined) {
        return JSON.parse(block.text) as Json;
      }
    }
    throw new Error(`'${tool}' answered no text content`);
  }
}

// Same statement as cypher/import_openlineage.cypher (test/openlineage.test.mjs fails if they drift):
// an installed extension cannot read the repo, so it carries its own copy.
const WRITE = `UNWIND $rows AS row
MERGE (st:Entity {id: row.store})
  ON CREATE SET st:Store, st.kind = 'store', st.title = row.store, st.system = row.store, st.description = 'Store first seen in OpenLineage'
MERGE (i:Entity {id: row.input})
  ON CREATE SET i:Derived, i.kind = 'derived', i.title = row.input, i.system = row.inputStore, i.actionCode = 'delete', i.action = 'Delete', i.description = 'Dataset first seen in OpenLineage'
MERGE (o:Entity {id: row.output})
  ON CREATE SET o.kind = row.kind, o.title = row.output, o.system = row.store, o.actionCode = 'delete', o.action = 'Delete', o.description = 'Output of ' + row.job + ' (OpenLineage run ' + row.runId + ')'
FOREACH (_ IN CASE WHEN o.kind = 'embedding' THEN [1] ELSE [] END | SET o:Embedding)
FOREACH (_ IN CASE WHEN o.kind = 'derived' THEN [1] ELSE [] END | SET o:Derived)
MERGE (i)-[d:DERIVED_INTO]->(o)
  SET d.job = row.job, d.runId = row.runId, d.source = 'openlineage'
MERGE (o)-[s:STORED_IN]->(st)
  SET s.source = 'openlineage'
RETURN row.input AS input, row.job AS job, row.output AS output, row.store AS store`;

interface Dataset { namespace: string; name: string }
interface RunEvent { eventType?: string; run: { runId: string }; job: { namespace: string; name: string }; inputs?: Dataset[]; outputs?: Dataset[] }

// Same mapping as lib/openlineage.js: store = namespace host, lineage id = last segment of the dataset name.
const storeOf = (ds: Dataset) => ds.namespace.replace(/^[a-z0-9+.-]+:\/\//i, "").split(/[/:]/)[0];
const idOf = (ds: Dataset) => ds.name.split(/[/.]/).pop() ?? ds.name;

function rowsFromEvents(events: RunEvent[]): Json[] {
  return events
    .filter((e) => (e.eventType ?? "COMPLETE") === "COMPLETE")
    .flatMap((e) =>
      (e.inputs ?? []).flatMap((i) =>
        (e.outputs ?? []).map((o) => ({
          input: idOf(i),
          inputStore: storeOf(i),
          output: idOf(o),
          store: storeOf(o),
          kind: storeOf(o) === "vector-index" ? "embedding" : "derived",
          job: `${e.job.namespace}/${e.job.name}`,
          runId: e.run.runId,
        }))
      )
    );
}

/** Reads RunEvent JSON files (a file or a folder of *.json) and writes them as DERIVED_INTO / STORED_IN edges. */
async function walk(client: Client, envelope: Json): Promise<void> {
  const fs = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const target = String(envelope.PATH ?? "");
  if (!target) throw new Error("pass a RunEvent .json file or a folder of them");
  const files = fs.statSync(target).isDirectory()
    ? fs.readdirSync(target).filter((f: string) => f.endsWith(".json")).sort().map((f: string) => path.join(target, f))
    : [target];
  const rows = rowsFromEvents(files.map((f: string) => JSON.parse(fs.readFileSync(f, "utf8")) as RunEvent));
  const written = await client.call("write_cypher", { statement: WRITE, parameters: { rows } });
  const counts = (written.counts ?? {}) as Json;
  await client.call("report_output", {
    text: `${NAME}: ${files.length} RunEvent file(s) -> ${rows.length} input/output pairs; created ${String(counts.nodes_created ?? 0)} node(s), ${String(counts.relationships_created ?? 0)} relationship(s)`,
    starters: ["MATCH (a)-[d:DERIVED_INTO {source: 'openlineage'}]->(b)-[:STORED_IN]->(s) RETURN a.id, d.job, b.id, s.id"],
  });
}

async function main(): Promise<void> {
  const client = new Client();
  await walk(client, await client.start());
}

main().then(
  // The session is over: exit. The stdin handle the line reader holds would
  // otherwise keep the process alive while the host waits for requests that
  // never come, and only its read deadline would end the run.
  () => process.exit(0),
  (error: unknown) => {
    process.stderr.write(`openlineage-to-lineage: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  },
);
