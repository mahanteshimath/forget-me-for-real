import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import LineageGraph, { reach } from "./LineageGraph.jsx";
import { CYPHER, openRelate } from "./relate.js";
import { DPDP_NOTE, GDPR_CLOCK, buildNotice, groupRecipients } from "../lib/legal.js";

const REPO = "https://github.com/mahanteshimath/forget-me-for-real";
const URL_PARAMS = new URLSearchParams(location.search);

// Per-dataset wording and sample parameters. Everything else (queries, plan, simulation) is the same code.
const DATASETS = {
  synthea: { label: "Hospital demo (Synthea)", who: "patient", pick: "Patient (Synthea synthetic)", search: "e.g. diabetes, sepsis, prediab*", sample: { node: "vector-index", store: "vector-index", text: "diabetes" } },
  jaffle: { label: "jaffle_shop (real dbt lineage)", who: "customer", pick: "Customer (jaffle_shop sample seeds)", search: "e.g. customers, first_name, stg_orders", sample: { text: "customers" } },
};
const initialDataset = DATASETS[URL_PARAMS.get("dataset")] ? URL_PARAMS.get("dataset") : "synthea";

const STAGES = [
  ["record", "Source records", "HAS_RECORD"],
  ["derived", "Derived copies & embeddings", "DERIVED_INTO"],
  ["store", "Storage systems", "STORED_IN"],
  ["consumer", "Services that read them", "CONSUMED_BY · READ_BY"],
];
const PHASES = { 1: "Stop the readers", 2: "Purge copies, deepest first", 3: "Erase or restrict sources", 4: "Verify each store", 5: "Investigate suspected copies (no lineage)", 6: "Notify recipients (Art. 19)" };
const STATUSES = ["proposed", "acknowledged", "verified"];
const QUERY_NAMES = ["trace", "shared_chunks", "retention_blocks", "deletion_order", "blind_spots", "suspected_copies", "recipient_notices", "erasure_request", "blast_radius", "holders", "search", "simulate_erasure", "verify", "real_lineage_trace"];
const stageOf = (kind) => (kind === "embedding" ? "derived" : kind);
// What "delete the patient record" reaches without lineage: the subject and its directly linked records.
const recordOnly = (node) => node.kind === "subject" || node.kind === "record";

function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const csvCell = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;

function planRows(order, why, statuses) {
  return order.map((row, i) => ({
    step: i + 1,
    phase: `${row.phase}. ${PHASES[row.phase]}`,
    target: row.id,
    title: row.title,
    kind: row.kind,
    system: row.system,
    actionCode: row.actionCode,
    action: row.action,
    why: row.why ?? (why[row.id] ?? []).join(" → "),
    status: statuses[row.id] ?? "proposed",
  }));
}

function PlanView({ plan }) {
  if (!plan) return null;
  const lines = [];
  const walk = (op, depth) => {
    lines.push(`${"  ".repeat(depth)}${op.operator}${op.details ? `  ${op.details}` : ""}  · rows ${op.actual?.rows ?? "?"} · ${op.actual?.time_ms?.toFixed(2) ?? "?"} ms`);
    for (const child of op.children ?? []) walk(child, depth + 1);
  };
  walk(plan.root, 0);
  return <pre className="plan-tree">{lines.join("\n")}</pre>;
}

function Receipt({ relate, graph, bootError, subjectId, dataset }) {
  const [name, setName] = useState("trace");
  const [plan, setPlan] = useState(null);
  const [planError, setPlanError] = useState("");
  useEffect(() => { setPlan(null); setPlanError(""); }, [name, subjectId]);
  const sample = DATASETS[dataset].sample;
  const first = (kind) => graph?.nodes.find((n) => n.kind === kind)?.id;
  const params = { subject: subjectId, node: sample.node ?? first("record"), store: sample.store ?? first("store"), text: sample.text };
  const profile = () => {
    try { setPlan(relate.profile(name, params)); } catch (e) { setPlanError(e.message); }
  };
  return (
    <aside className="receipt" aria-label="Relate query receipt">
      <div className="receipt-head">
        <span className={`pulse${!relate && !bootError ? " is-busy" : ""}`} />
        {bootError ? "Relate failed to start" : relate ? "Relate WASM · live in this tab" : "Loading Relate WASM…"}
      </div>
      <dl>
        <div><dt>Store (snapshot of)</dt><dd><code>{relate?.store ?? "data/forget-me-demo.rl"}</code></dd></div>
        <div><dt>Whole store</dt><dd className="num">{relate ? `${relate.counts.nodes} nodes · ${relate.counts.relationships} rels` : "—"}</dd></div>
        <div><dt>Engine start + load</dt><dd className="num">{relate ? `${relate.bootMs} ms` : "—"}</dd></div>
        <div><dt>Paths walked</dt><dd className="num">{graph?.paths ?? "—"}</dd></div>
        <div><dt>Trace query</dt><dd className="num">{graph ? `${graph.ms} ms` : "—"}</dd></div>
      </dl>
      <details>
        <summary>View the Cypher (same files as the CLI and MCP)</summary>
        <div className="query-tabs" role="tablist" aria-label="Named queries">
          {QUERY_NAMES.map((q) => (
            <button key={q} role="tab" aria-selected={q === name} className={q === name ? "is-on" : ""} onClick={() => setName(q)}>{q}</button>
          ))}
        </div>
        <pre>{CYPHER[name]}</pre>
        {name !== "simulate_erasure" && (
          <button className="ghost-button" onClick={profile} disabled={!relate}>PROFILE this query in the browser</button>
        )}
        {planError && <p className="error-message">{planError}</p>}
        <PlanView plan={plan} />
      </details>
    </aside>
  );
}

function Inspector({ relate, graph, nodeId, onClose, who }) {
  const node = graph.nodes.find((item) => item.id === nodeId);
  const lit = useMemo(() => reach(graph, nodeId), [graph, nodeId]);
  const blast = useMemo(() => relate.run("blast_radius", { node: nodeId }), [relate, nodeId]);
  const holders = useMemo(() => (node?.kind === "store" ? relate.run("holders", { store: nodeId }) : null), [relate, node, nodeId]);
  if (!node) return null;
  return (
    <aside className="inspector" aria-live="polite">
      <button className="inspector-close" onClick={onClose} aria-label="Clear selection">×</button>
      <span className={`kind-chip kind-${stageOf(node.kind)}`}>{node.kind}</span>
      <h3>{node.title}</h3>
      <p>{node.description}</p>
      <code>{node.id}</code>
      <dl>
        <div><dt>System</dt><dd>{node.system}</dd></div>
        <div><dt>Proposed action</dt><dd>{node.action}</dd></div>
        <div><dt>In this request</dt><dd className="num">{lit.size - 1} connected objects</dd></div>
        <div>
          <dt>Blast radius</dt>
          <dd>          <span className="num">{blast.rows.length}</span> downstream, all {who}s{blast.rows.length ? `: ${blast.rows.slice(0, 4).map((r) => r.title).join(", ")}${blast.rows.length > 4 ? "…" : ""}` : ""} <small className="num">({blast.ms} ms)</small></dd>
        </div>
        {holders && (
          <div>
            <dt>Still holds data for</dt>
                      <dd><span className="num">{holders.rows.length}</span> {who}s: {holders.rows.slice(0, 4).map((r) => r.subject).join(", ")}{holders.rows.length > 4 ? "…" : ""}</dd>
          </div>
        )}
      </dl>
    </aside>
  );
}

function Search({ relate, onPick, placeholder }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const submit = (event) => {
    event.preventDefault();
    if (!text.trim()) return;
    try { setResult(relate.run("search", { text: text.trim() })); } catch (e) { setResult({ error: e.message }); }
  };
  return (
    <form className="search" onSubmit={submit} role="search">
      <label htmlFor="search">Or search every record and copy (full-text index)</label>
      <div className="search-row">
        <input id="search" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} disabled={!relate} />
        <button className="secondary-button" disabled={!relate}>Search</button>
      </div>
      {result?.error && <p className="error-message">{result.error}</p>}
      {result?.rows && (
        <ul className="search-results">
          {!result.rows.length && <li className="muted">No matches.</li>}
          {result.rows.slice(0, 6).map((r) => (
            <li key={`${r.subjectId}:${r.id}`}>
              <button type="button" onClick={() => onPick(r.subjectId, r.id)}><b>{r.subject}</b><small>{r.title}</small></button>
            </li>
          ))}
          {result.rows.length > 0 && <li className="muted num">{result.rows.length} hits · {result.ms} ms</li>}
        </ul>
      )}
    </form>
  );
}

function Findings({ findings, who }) {
  const { shared, retention, blind, suspect } = findings;
  return (
    <section className="findings" aria-labelledby="findings-title">
      <div className="panel-heading">
        <div><span className="step-number">03</span><h2 id="findings-title">What a flat table can't tell you</h2></div>
      </div>
      <div className="finding-grid">
        <article className="finding finding-shared">
          <h3>Shared chunks <small className="num">{shared.rows.length}</small></h3>
          <p>Copies built from this {who} <em>and</em> someone else. Deleting them damages the other record, so they need <b>redaction and re-embedding, not deletion</b>.</p>
          {shared.rows.map((r) => (
            <div className="two-way" key={`${r.id}:${r.otherId}`}>
              <ol>{r.ourPath.map((step, i) => <li key={i}>{step}</li>)}</ol>
              <ol className="theirs">{r.theirPath.map((step, i) => <li key={i}>{step}</li>)}</ol>
            </div>
          ))}
          {!shared.rows.length && <p className="muted">None: every copy of this {who}'s data is theirs alone.</p>}
        </article>
        <article className="finding finding-rule">
          <h3>Retention blocks <small className="num">{retention.rows.length}</small></h3>
          <p>GDPR Art. 17(3)(b) lets a legal duty to keep records override erasure. These sources get <b>restricted, not erased</b>.</p>
          <ul>
            {retention.rows.map((r) => (
              <li key={r.id}><b>{r.record}</b><small>{r.law} · {r.years} yrs from {r.lastActivity} → keep until <span className="num">{r.keepUntil}</span></small></li>
            ))}
          </ul>
          {!retention.rows.length && <p className="muted">None modeled for this dataset.</p>}
        </article>
        <article className="finding finding-blind">
          <h3>Blind spots <small className="num">{blind.rows.length}</small></h3>
          <p>Services that read a store holding this {who}'s data, but no lineage edge says what they read. The plan can't verify them, so it says so.</p>
          <ul>
            {blind.rows.map((r) => <li key={`${r.id}:${r.store}`}><b>{r.consumer}</b><small>reads {r.store} · {r.objects} of this {who}'s objects inside</small></li>)}
          </ul>
          {!blind.rows.length && <p className="muted">None modeled for this dataset.</p>}
        </article>
        <article className="finding finding-suspect">
          <h3>Suspected copies (no lineage) <small className="num">{suspect.rows.length}</small></h3>
          <p>Objects that mention this {who} but no lineage path reaches. Found by full-text search plus a <b>toy local embedding</b>; they are suspicions to investigate, not proof.</p>
          <ul>
            {suspect.rows.map((r) => (
              <li key={r.id}><b>{r.title}</b><small>in {r.stores.join(", ")} · text score <span className="num">{r.textScore}</span> · similarity <span className="num">{r.vectorScore}</span></small><small>Why suspected: {r.reason}</small></li>
            ))}
          </ul>
          {!suspect.rows.length && <p className="muted">None found by content search. That does not prove there are none.</p>}
        </article>
      </div>
    </section>
  );
}

// After a simulated erasure the trace holds only retained records and the stores that keep them.
function retained(graph) {
  const title = (id) => graph.nodes.find((n) => n.id === id)?.title ?? id;
  const placed = graph.edges.filter((e) => e.type === "STORED_IN");
  const records = graph.nodes.filter((n) => n.kind === "record");
  if (!records.length) return "";
  const stores = new Set(placed.map((e) => e.to));
  const multi = records.map((r) => [r, placed.filter((e) => e.from === r.id)]).filter(([, held]) => held.length > 1);
  return `: ${records.length} retained records, ${placed.length} record-store copies across ${stores.size} systems`
    + (multi.length ? ` (${multi.map(([r, held]) => `${r.title} is held by ${held.map((e) => title(e.to)).join(" and ")}`).join("; ")})` : "");
}

const TOUR = [
  { target: "graph-title", text: "Record-only delete: deleting the patient's records misses every copy greyed out here." },
  { target: "graph-title", text: "Blast radius of the RAG vector index: one store feeds the copilot and holds every patient." },
  { target: "findings-title", text: "What a flat table can't tell you: shared chunks, retention blocks, blind spots and suspected copies with no lineage." },
  { target: "plan-title", text: "Simulated erasure: the plan runs inside a Relate transaction in this tab, then the trace is re-run. Retained records stay, restricted." },
  { target: "plan-title", text: "Reset rolls the transaction back. Nothing outside this browser tab changed." },
];

function Tour({ step, onStep, onClose }) {
  const next = useRef(null);
  useEffect(() => {
    next.current?.focus();
    document.getElementById(TOUR[step].target)?.scrollIntoView({ behavior: "smooth", block: "start" });
    const key = (e) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" && step < TOUR.length - 1) onStep(step + 1);
      if (e.key === "ArrowLeft" && step > 0) onStep(step - 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [step]);
  const last = step === TOUR.length - 1;
  return (
    <div className="tour" role="dialog" aria-modal="false" aria-labelledby="tour-title">
      <p id="tour-title"><b>Tour {step + 1} / {TOUR.length}</b></p>
      <p aria-live="polite">{TOUR[step].text}</p>
      <div className="tour-actions">
        <button className="secondary-button" onClick={onClose}>Skip (Esc)</button>
        <button className="secondary-button" onClick={() => onStep(step - 1)} disabled={!step}>Back</button>
        <button ref={next} className="primary-button compact" onClick={() => (last ? onClose() : onStep(step + 1))}>{last ? "Done" : "Next →"}</button>
      </div>
    </div>
  );
}

function RequestClock({ row, who }) {
  const late = row?.daysLeft < 0;
  return (
    <div className="request-clock" role="note">
      {row?.receivedOn ? (
        <p>
          <b>Request clock (GDPR Art. 12(3)):</b> received <span className="num">{row.receivedOn}</span> · due <b className="num">{row.dueOn}</b> ·{" "}
          <b className={`num${late ? " is-late" : ""}`}>{late ? `${-row.daysLeft} days overdue` : `${row.daysLeft} days left`}</b>
          <small>Can be extended to <span className="num">{row.extendedDueOn}</span> for complex or numerous requests. {row.id} is a synthetic request.</small>
        </p>
      ) : (
        <p><b>Request clock (GDPR Art. 12(3)):</b> no erasure request on file for this {who}; the demo has three synthetic ones. {GDPR_CLOCK}</p>
      )}
      <small>{DPDP_NOTE}</small>
    </div>
  );
}

function Notices({ groups, notices }) {
  return (
    <div className="recipients">
      <div className="recipients-head">
        <h3>Notify recipients (GDPR Art. 19) <small className="num">{groups.length}</small></h3>
        {groups.length > 1 && <button className="secondary-button" onClick={() => download("art19-notices.txt", "text/plain", Object.values(notices).join("\n----------------------------------------\n\n"))}>Download all</button>}
      </div>
      <p>Art. 19 makes the controller tell every recipient the data was disclosed to about an erasure or restriction, unless that is impossible or disproportionate. These are the third-party stores the lineage says hold this subject's data; each notice is a draft, nothing is sent.</p>
      {groups.length ? (
        <ul>
          {groups.map((g) => (
            <li key={g.id}>
              <div><b>{g.recipient}</b><small>{g.objects.map((o) => `${o.object}: ${o.path.join(" → ")}`).join(" · ")}</small></div>
              <button className="secondary-button" onClick={() => download(`art19-notice-${g.id}.txt`, "text/plain", notices[g.id])}>Download notice (.txt)</button>
            </li>
          ))}
        </ul>
      ) : <p className="muted">No third-party recipient is modeled for this subject, so there is nobody to notify. That does not prove none exists.</p>}
    </div>
  );
}

function Plan({ relate, subject, graph, findings, who, statuses, setStatuses, simulation, onSimulate, onReset }) {
  const { order, suspect, retention, recipients, request } = findings;
  const clock = request.rows[0];
  const groups = groupRecipients(recipients.rows);
  const today = new Date().toISOString().slice(0, 10);
  // What each disclosed object is asked to do: restricted while a retention rule applies, erased otherwise.
  const actions = Object.fromEntries(order.rows.map((r) => {
    const keep = retention.rows.find((k) => k.id === r.id);
    return [r.id, r.actionCode === "restrict" ? { action: "restrict", until: keep?.keepUntil, law: keep?.law } : { action: "erase" }];
  }));
  const notices = Object.fromEntries(groups.map((g) => [g.id, buildNotice({ subject, request: clock, recipient: g, actions, today })]));
  const investigate = suspect.rows.map((r) => ({
    phase: 5, id: r.id, title: r.title, kind: "derived", system: r.stores.join(", "),
    actionCode: "investigate", action: "Investigate and link or purge", why: r.reason,
  }));
  const notify = groups.map((g) => ({
    phase: 6, id: `notice-${g.id}`, title: `Notice to ${g.recipient}`, kind: "store", system: "Third party",
    actionCode: "notify", action: "Send the Art. 19 notice (draft below)", why: g.objects[0].path.join(" → "),
  }));
  const rows = planRows([...order.rows, ...investigate, ...notify], graph.why, statuses);
  const exportJson = () => download("forget-me-deletion-plan.json", "application/json", JSON.stringify({
    title: "Forget Me For Real: dry-run erasure plan",
    generatedAt: new Date().toISOString(),
    subject: { id: subject.id, name: subject.title, synthetic: true },
    execution: "dry run; no external system was contacted",
    coverage: "Only objects and lineage edges modeled in the demo graph are included.",
    request: clock?.receivedOn ? { id: clock.id, law: clock.law, receivedOn: clock.receivedOn, dueOn: clock.dueOn, daysLeft: clock.daysLeft, extendedDueOn: clock.extendedDueOn } : null,
    recipients: groups,
    steps: rows,
  }, null, 2));
  const exportCsv = () => {
    const keys = Object.keys(rows[0] ?? {});
    download("forget-me-deletion-plan.csv", "text/csv", [keys.join(","), ...rows.map((r) => keys.map((k) => csvCell(r[k])).join(","))].join("\n"));
  };
  const advance = (id) => setStatuses((s) => ({ ...s, [id]: STATUSES[(STATUSES.indexOf(s[id] ?? "proposed") + 1) % STATUSES.length] }));

  return (
    <section className="plan-panel" aria-labelledby="plan-title">
      <div className="panel-heading">
        <div><span className="step-number">04</span><h2 id="plan-title">Dry-run erasure plan for {subject.title}</h2></div>
        <div className="plan-actions">
          <button className="secondary-button" onClick={exportCsv}>CSV</button>
          <button className="secondary-button" onClick={exportJson}>JSON</button>
          <button className="secondary-button" onClick={() => window.print()}>Print</button>
        </div>
      </div>
      <RequestClock row={clock} who={who} />
      <div className="simulate">
        {simulation ? (
          <>
            <p role="status">
              <b className="num">{simulation.erasablePaths}</b> erasable paths remaining · <b className="num">{simulation.restrictedPaths}</b> paths kept under restriction{retained(graph)}.
              <small> Simulated inside a Relate transaction in this tab, then re-traced. Nothing outside the browser changed.</small>
            </p>
            <button className="secondary-button" onClick={onReset}>Reset (roll back)</button>
          </>
        ) : (
          <>
            <p>Apply the plan to the in-browser copy, then re-run the trace to check what is left.</p>
            <button className="primary-button compact" onClick={onSimulate} disabled={!relate}>Simulate erasure in this tab</button>
          </>
        )}
      </div>
      <div className="table-wrap">
        <table className="plan-table">
          <thead>
            <tr><th>#</th><th>Object</th><th>Action</th><th>Why (graph path)</th><th>Status</th></tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <Fragment key={row.target}>
                {(i === 0 || rows[i - 1].phase !== row.phase) && (
                  <tr className="phase-row"><th colSpan={5}>{row.phase}</th></tr>
                )}
                <tr className={`kind-${stageOf(row.kind)}`}>
                  <td className="num">{row.step}</td>
                  <td><b><i className="kind-swatch" />{row.title}</b><small>{row.system}</small></td>
                  <td><em className={`action-tag tag-${row.actionCode}`}>{row.action}</em></td>
                  <td className="why">{row.why}</td>
                  <td><button className={`status status-${row.status}`} onClick={() => advance(row.target)} title="Click to advance (simulated workflow)">{row.status}</button></td>
                </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <Notices groups={groups} notices={notices} />
      <p className="boundary-note">
        This is a plan, not an erasure receipt. Statuses are a simulated workflow. The graph can't see copies nobody
        modeled, third-party backups, or whether trained model weights need remediation; blind spots above are where
        the model already knows it is incomplete.
      </p>
    </section>
  );
}

function RealMeta({ meta }) {
  const s = meta.source;
  return (
    <section className="real-meta" aria-labelledby="real-meta-title">
      <h2 id="real-meta-title">Real metadata, not hand-modeled</h2>
      <p>
        The lineage is the <code>manifest.json</code> that <code>dbt parse</code> writes for{" "}
        <a href={`https://github.com/${s.repo}/tree/${s.commit}`} target="_blank" rel="noreferrer">{s.repo}</a> at{" "}
        <code>{s.commit.slice(0, 7)}</code> ({s.license}), plus the <code>catalog.json</code> from <code>dbt docs generate</code> ({s.tool}).
        Customers are the rows of the sample's seed CSVs.
      </p>
      <ul className="meta-stats">
        <li><b className="num">{meta.models}</b> models ({meta.tables} tables, {meta.views} views) and <b className="num">{meta.seeds}</b> seeds</li>
        <li><b className="num">{meta.lineageEdges}</b> lineage edges + <b className="num">{meta.placementEdges}</b> <code>STORED_IN</code></li>
        <li><b className="num">{meta.directColumns + meta.linkableColumns}</b> personal-data columns ({meta.directColumns} direct, {meta.linkableColumns} linkable)</li>
        <li><b className="num">{meta.exposures}</b> exposures declared</li>
      </ul>
      <p className="muted">
        Modeled by us: which customer's rows sit in which seed (the CSVs' own keys) and the assumption that every model reading a source
        holds those rows. Synthetic: the pending erasure requests. Numbers: <code>npm run benchmark</code> → docs/results.md.
      </p>
    </section>
  );
}

export default function App() {
  const [dataset, setDataset] = useState(initialDataset);
  const [relate, setRelate] = useState(null);
  const [bootError, setBootError] = useState("");
  const [subjects, setSubjects] = useState([]);
  const [subjectId, setSubjectId] = useState("");
  const [graph, setGraph] = useState(null);
  const [findings, setFindings] = useState(null);
  const [mode, setMode] = useState(() => (URL_PARAMS.get("view") === "record-only" ? "naive" : "graph"));
  const [selectedId, setSelectedId] = useState(null);
  const [statuses, setStatuses] = useState({});
  const [simulation, setSimulation] = useState(null);
  const [error, setError] = useState("");
  const [tourStep, setTourStep] = useState(URL_PARAMS.get("tour") === "1" && initialDataset === "synthea" ? 0 : null);
  const planRef = useRef(null);
  const pendingSelect = useRef(URL_PARAMS.get("focus"));
  const ds = DATASETS[dataset];

  useEffect(() => {
    let live = true;
    let opened;
    openRelate(dataset)
      .then((db) => {
        if (!live) return db.close();
        opened = db;
        const list = db.run("subjects").rows;
        setRelate(db);
        setSubjects(list);
        const wanted = new URLSearchParams(location.search).get("subject");
        setSubjectId((list.find((s) => s.id === wanted) ?? list.find((s) => s.featured) ?? list[0])?.id ?? "");
      })
      .catch((e) => live && setBootError(e.message));
    return () => { live = false; opened?.close(); };
  }, [dataset]);

  // Switching dataset reopens Relate with that dataset's graph; every query below is unchanged.
  const chooseDataset = (key) => {
    if (key === dataset) return;
    setRelate(null); setSubjects([]); setSubjectId(""); setGraph(null); setFindings(null);
    setSimulation(null); setStatuses({}); setSelectedId(null); setBootError(""); setError(""); setTourStep(null);
    pendingSelect.current = null;
    history.replaceState(null, "", `?dataset=${key}`);
    setDataset(key);
  };

  const query = (id) => {
    try {
      setGraph(relate.trace(id));
      setFindings({
        shared: relate.run("shared_chunks", { subject: id }),
        retention: relate.run("retention_blocks", { subject: id }),
        blind: relate.run("blind_spots", { subject: id }),
        suspect: relate.run("suspected_copies", { subject: id }),
        order: relate.run("deletion_order", { subject: id }),
        recipients: relate.run("recipient_notices", { subject: id }),
        request: relate.run("erasure_request", { subject: id }),
      });
      setError("");
    } catch (e) {
      setError(e.message);
    }
  };

  useEffect(() => {
    if (!relate || !subjectId) return;
    relate.reset();
    setSimulation(null);
    setStatuses({});
    setSelectedId(pendingSelect.current);
    pendingSelect.current = null;
    query(subjectId);
  }, [relate, subjectId]);

  const simulate = () => {
    try {
      const result = relate.simulate(subjectId);
      setSimulation(result);
      setStatuses(Object.fromEntries(findings.order.rows.map((r) => [r.id, "verified"])));
      setSelectedId(null);
      setGraph(relate.trace(subjectId));
    } catch (e) {
      setError(e.message);
    }
  };
  const reset = () => {
    relate.reset();
    setSimulation(null);
    setStatuses({});
    query(subjectId);
  };

  // Keep ?dataset=&subject=&view=&focus=&tour= in sync so any state can be shared as a link.
  useEffect(() => {
    if (!subjectId) return;
    const params = new URLSearchParams({ subject: subjectId, view: mode === "naive" ? "record-only" : "graph" });
    if (dataset !== "synthea") params.set("dataset", dataset);
    if (selectedId) params.set("focus", selectedId);
    if (tourStep !== null) params.set("tour", "1");
    history.replaceState(null, "", `?${params}`);
  }, [dataset, subjectId, mode, selectedId, tourStep]);

  // Each tour step sets its own state, so Back and Next work in any order.
  const ready = Boolean(findings);
  useEffect(() => {
    if (tourStep === null || !ready) return;
    if (tourStep === 3) { if (!simulation) simulate(); return; }
    if (simulation) reset();
    setMode(tourStep === 0 ? "naive" : "graph");
    setSelectedId(tourStep === 1 ? "vector-index" : null);
  }, [tourStep, ready]);

  const subject = subjects.find((item) => item.id === subjectId);
  const counts = useMemo(() => {
    const tally = {};
    for (const node of graph?.nodes ?? []) tally[stageOf(node.kind)] = (tally[stageOf(node.kind)] ?? 0) + 1;
    return tally;
  }, [graph]);
  const missed = useMemo(() => new Set(mode === "naive" ? (graph?.nodes ?? []).filter((n) => !recordOnly(n)).map((n) => n.id) : []), [graph, mode]);
  const reached = (graph?.nodes.length ?? 0) - 1;
  const naiveReached = (graph?.nodes ?? []).filter((n) => n.kind === "record").length;

  return (
    <div className="forget-app">
      <a className="skip-link" href="#workspace">Skip to the demo</a>
      <header className="forget-header">
        <a className="forget-brand" href="/" aria-label="Forget Me For Real home">
          <span className="forget-mark" aria-hidden>F</span>
          <span><b>Forget Me For Real</b><small>Erasure lineage on Relate</small></span>
        </a>
        <nav className="header-nav" aria-label="Project">
          {dataset === "synthea" && <button className="tour-button" onClick={() => setTourStep(0)} disabled={!findings}>Take the 60-second tour</button>}
          <a href={REPO} target="_blank" rel="noreferrer">Source on GitHub ↗</a>
          <span className="demo-badge"><i /> {dataset === "synthea" ? "Synthetic data" : "Public sample data"} · dry run</span>
        </nav>
      </header>

      <main className="forget-main">
        <section className="intro">
          <div className="intro-copy">
            <span className="eyebrow">For the privacy officer handling an erasure request</span>
            <h1>Find every copy.<br /><em>Follow every consequence.</em></h1>
            {dataset === "synthea" ? (
              <p>
                A patient asks to be forgotten under GDPR Art. 17 or India's DPDP Act 2023. Deleting the chart is the
                easy part. The visit notes generated from it, their embeddings in a RAG index, the training rows and the
                marketing CRM are the copies that get missed. Today that hunt runs on spreadsheets and email threads between
                teams. Here it is a graph traversal, running in Relate inside this browser tab.
              </p>
            ) : (
              <p>
                A customer asks to be forgotten under GDPR Art. 17 or India's DPDP Act 2023. Deleting their rows from the source tables is the
                easy part. The staging views and the models built from them are the copies that get missed. This is a real dbt project: the lineage
                is the project's own manifest, traced by Relate inside this browser tab.
              </p>
            )}
          </div>
          <Receipt relate={relate} graph={graph} bootError={bootError} subjectId={subjectId} dataset={dataset} />
        </section>

        <div className="dataset-bar">
          <span id="dataset-label">Dataset</span>
          <div className="toggle" role="radiogroup" aria-labelledby="dataset-label">
            {Object.entries(DATASETS).map(([key, d]) => (
              <button key={key} role="radio" aria-checked={dataset === key} className={dataset === key ? "is-on" : ""} onClick={() => chooseDataset(key)}>{d.label}</button>
            ))}
          </div>
        </div>
        {dataset === "jaffle" && relate?.meta && <RealMeta meta={relate.meta} />}

        {bootError && <p className="error-banner" role="alert">Could not start the in-browser Relate graph: {bootError}. Try reloading; the app needs WebAssembly.</p>}

        <div className="forget-workspace" id="workspace">
          <section className="request-panel" aria-labelledby="request-title">
            <div className="panel-heading">
              <div><span className="step-number">01</span><h2 id="request-title">Choose a request</h2></div>
            </div>
            <label htmlFor="subject">{ds.pick}</label>
            <div className="select-wrap">
              <select id="subject" value={subjectId} onChange={(event) => setSubjectId(event.target.value)} disabled={!subjects.length}>
                {!subjects.length && <option>{bootError ? "Unavailable" : "Starting Relate…"}</option>}
                {subjects.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
              </select>
            </div>
            {subject && <p className="request-copy">{subject.description}</p>}
            <ol className="stage-list" aria-label="What the traversal found">
              {STAGES.map(([kind, label, rel]) => (
                <li key={kind} className={mode === "naive" && kind !== "record" ? "is-missed" : ""}>
                  <i className={`kind-swatch kind-${kind}`} />
                  <span>{label}<small>{rel}</small></span>
                  <b className="num">{graph ? counts[kind] ?? 0 : <span className="skeleton-dot" />}</b>
                </li>
              ))}
            </ol>
            <Search relate={relate} placeholder={ds.search} onPick={(id, node) => { if (id === subjectId) setSelectedId(node); else { pendingSelect.current = node; setSubjectId(id); } }} />
            <button className="primary-button" onClick={() => planRef.current?.scrollIntoView({ behavior: "smooth" })} disabled={!graph}>
              See the erasure plan <span aria-hidden>↓</span>
            </button>
          </section>

          <section className="graph-panel" aria-labelledby="graph-title">
            <div className="panel-heading">
              <div><span className="step-number">02</span><h2 id="graph-title">Lineage map</h2></div>
              <div className="toggle" role="radiogroup" aria-label="Deletion approach">
                <button role="radio" aria-checked={mode === "graph"} className={mode === "graph" ? "is-on" : ""} onClick={() => setMode("graph")}>Graph trace</button>
                <button role="radio" aria-checked={mode === "naive"} className={mode === "naive" ? "is-on" : ""} onClick={() => setMode("naive")}>Record-only delete</button>
              </div>
            </div>
            <p className="graph-hint" aria-live="polite">
              {!graph ? "Waiting for Relate…" : mode === "naive"
                ? <>Deleting from the {ds.who} record reaches <b className="num">{naiveReached}</b> of <b className="num">{reached}</b> objects. The <b className="num">{reached - naiveReached}</b> greyed out are missed.</>
                : simulation ? <>After the simulated erasure: what the trace still reaches.</>
                : <>The trace reaches <b className="num">{reached}</b> objects over <b className="num">{graph.edges.length}</b> links. Click any node for its blast radius.</>}
            </p>
            {error && <p className="error-message" role="alert">{error}</p>}
            <div className="graph-stage">
              {!graph && !bootError && (
                <div className="graph-skeleton" aria-label="Starting the Relate graph">
                  {[0, 1, 2, 3, 4].map((col) => (
                    <div key={col}>{Array.from({ length: [1, 4, 5, 4, 3][col] }, (_, row) => <span key={row} style={{ "--d": `${(col + row) * 70}ms` }} />)}</div>
                  ))}
                </div>
              )}
              {graph && graph.nodes.length > 0 && <LineageGraph graph={graph} selectedId={selectedId} onSelect={setSelectedId} missed={missed} />}
              {graph && !graph.nodes.length && <p className="graph-placeholder">No paths remain from this subject.</p>}
              {graph && selectedId && graph.nodes.some((n) => n.id === selectedId) && (
                <Inspector relate={relate} graph={graph} nodeId={selectedId} who={ds.who} onClose={() => setSelectedId(null)} />
              )}
            </div>
            <div className="lineage-legend" aria-label="Graph legend">
              <span><i className="kind-swatch kind-subject" />subject</span>
              {STAGES.map(([kind, label]) => <span key={kind}><i className={`kind-swatch kind-${kind}`} />{label.toLowerCase()}</span>)}
              <span><i className="kind-swatch kind-shared" />shared chunk (redact)</span>
            </div>
          </section>
        </div>

        {findings && <Findings findings={findings} who={ds.who} />}
        <div ref={planRef} className="plan-anchor">
          {findings && graph && subject && (
            <Plan relate={relate} subject={subject} graph={graph} findings={findings} who={ds.who} statuses={statuses} setStatuses={setStatuses}
              simulation={simulation} onSimulate={simulate} onReset={reset} />
          )}
        </div>
      </main>

      {tourStep !== null && <Tour step={tourStep} onStep={setTourStep} onClose={() => setTourStep(null)} />}
      <footer className="forget-footer">
        <p><b>Important:</b> the graph shows only modeled lineage. This demo builds a dry-run plan; it does not delete data or prove that unmodeled copies are gone. Not legal advice.</p>
        <p>
          Built for the Relate by Neo4j Hackathon; not affiliated with or endorsed by Neo4j. Patients from the public{" "}
          <a href="https://synthea.mitre.org/" target="_blank" rel="noreferrer">Synthea</a> sample · jaffle_shop lineage from{" "}
          <a href="https://github.com/dbt-labs/jaffle_shop_duckdb" target="_blank" rel="noreferrer">dbt-labs/jaffle_shop_duckdb</a> (Apache-2.0) · Graph engine{" "}
          <a href="https://relatedb.ai/" target="_blank" rel="noreferrer">Relate</a> (WebAssembly) ·{" "}
          <a href={REPO} target="_blank" rel="noreferrer">Source (MIT)</a>
        </p>
      </footer>
    </div>
  );
}
