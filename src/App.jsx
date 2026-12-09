import { useEffect, useMemo, useRef, useState } from "react";
import LineageGraph, { reach } from "./LineageGraph.jsx";
import LINEAGE_CYPHER from "../cypher/lineage.cypher?raw";

const REPO = "https://github.com/mahanteshimath/neo4J-relatedb";

async function requestJson(url, options) {
  const response = await fetch(url, options);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body;
}

const ACTION_TITLES = {
  erase: "Erase source and derived data",
  purge: "Purge or verify storage",
  review: "Manual review required",
  verify: "Validate downstream consumers",
};

const STAGES = [
  ["record", "Source records", "HAS_RECORD"],
  ["derived", "Derived data & embeddings", "DERIVED_INTO"],
  ["store", "Storage systems", "STORED_IN"],
  ["consumer", "Consuming services", "CONSUMED_BY"],
];
const stageOf = (kind) => (kind === "embedding" ? "derived" : kind);

function downloadManifest(subject, nodes) {
  const manifest = {
    title: "Forget Me For Real — simulated deletion plan",
    generatedAt: new Date().toISOString(),
    subject: { id: subject.id, name: subject.title, synthetic: true },
    execution: "dry-run — no external systems were contacted",
    coverage: "Only entities and lineage edges represented in the demo graph are included.",
    actions: nodes
      .filter((node) => node.kind !== "subject")
      .map(({ id, title, kind, system, actionCode, action, description }) => ({
        target: id,
        title,
        kind,
        system,
        actionCode,
        action,
        description,
      })),
  };
  const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "forget-me-deletion-plan.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Metrics({ graph }) {
  const artifacts = graph.nodes.filter((node) => ["record", "derived", "embedding"].includes(node.kind)).length;
  const systems = new Set(graph.nodes.filter((node) => node.kind !== "subject").map((node) => node.system)).size;
  const reviews = graph.nodes.filter((node) => node.actionCode === "review").length;
  const consumers = graph.nodes.filter((node) => node.kind === "consumer").length;
  const values = [
    [artifacts, "tracked data objects"],
    [systems, "systems in scope"],
    [reviews, "need manual review"],
    [consumers, "consuming services"],
  ];
  return (
    <dl className="impact-metrics">
      {values.map(([value, label]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
}

function ActionPlan({ graph, subject }) {
  const groups = useMemo(() => {
    const grouped = new Map();
    for (const node of graph.nodes.filter((item) => item.kind !== "subject")) {
      const entries = grouped.get(node.actionCode) ?? [];
      entries.push(node);
      grouped.set(node.actionCode, entries);
    }
    return [...grouped.entries()];
  }, [graph]);

  return (
    <section className="plan-panel" aria-labelledby="plan-title">
      <div className="panel-heading">
        <div>
          <span className="step-number">03</span>
          <h2 id="plan-title">Dry-run deletion plan for {subject.title}</h2>
        </div>
        <button className="secondary-button" onClick={() => downloadManifest(subject, graph.nodes)}>Export manifest (JSON)</button>
      </div>
      <Metrics graph={graph} />
      <div className="action-groups">
        {groups.map(([code, entries], index) => (
          <div className="action-group" key={code} style={{ "--i": index }}>
            <h3><span className={`action-dot dot-${code}`} />{ACTION_TITLES[code]}<small>{entries.length}</small></h3>
            <ul>
              {entries.map((node) => (
                <li key={node.id}>
                  <span><b>{node.title}</b><small>{node.system} · {node.description}</small></span>
                  <em className={`action-tag tag-${code}`}>{node.action}</em>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p className="boundary-note">
        This is a plan, not an erasure receipt. It cannot verify systems not represented here, third-party backups,
        or whether trained model weights require remediation.
      </p>
    </section>
  );
}

function Inspector({ graph, nodeId, onClose }) {
  const node = graph.nodes.find((item) => item.id === nodeId);
  const lit = useMemo(() => reach(graph, nodeId), [graph, nodeId]);
  if (!node) return null;
  const affected = reach(graph, nodeId, false).size - 1;
  return (
    <aside className="inspector" aria-live="polite">
      <button className="inspector-close" onClick={onClose} aria-label="Clear selection">×</button>
      <span className={`kind-chip kind-${stageOf(node.kind)}`}>{node.kind}</span>
      <h3>{node.title}</h3>
      <p>{node.description}</p>
      <dl>
        <div><dt>System</dt><dd>{node.system}</dd></div>
        <div><dt>Proposed action</dt><dd>{node.action}</dd></div>
        <div><dt>Connected in this request</dt><dd className="num">{lit.size - 1} objects · {affected} downstream</dd></div>
      </dl>
      <code>{node.id}</code>
    </aside>
  );
}

function RelateReceipt({ graph, loading }) {
  const query = graph?.query;
  return (
    <aside className="receipt" aria-label="Relate query receipt">
      <div className="receipt-head"><span className={`pulse${loading ? " is-busy" : ""}`} />Relate · embedded · read-only</div>
      <dl>
        <div><dt>Store</dt><dd><code>{query?.store ?? "data/forget-me-demo.rl"}</code></dd></div>
        <div><dt>Paths matched</dt><dd className="num">{query?.paths ?? "—"}</dd></div>
        <div><dt>Nodes · links</dt><dd className="num">{graph ? `${graph.nodes.length} · ${graph.edges.length}` : "—"}</dd></div>
        <div><dt>Query time</dt><dd className="num">{query ? `${query.ms} ms` : "—"}</dd></div>
      </dl>
      <details>
        <summary>View the Cypher</summary>
        <pre>{LINEAGE_CYPHER.trim()}</pre>
      </details>
    </aside>
  );
}

export default function App() {
  const [subjects, setSubjects] = useState([]);
  const [subjectId, setSubjectId] = useState("");
  const [graph, setGraph] = useState(null);
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [planReady, setPlanReady] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const [error, setError] = useState("");
  const planRef = useRef(null);

  useEffect(() => {
    let active = true;
    requestJson("/api/subjects.json")
      .then((items) => {
        if (!active) return;
        setSubjects(items);
        setSubjectId((items.find((item) => item.title === "Mahantesh Hiremath") ?? items[0])?.id ?? "");
      })
      .catch((cause) => active && setError(cause.message))
      .finally(() => active && setLoadingSubjects(false));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!subjectId) return;
    const controller = new AbortController();
    setLoadingGraph(true);
    setGraph(null);
    setPlanReady(false);
    setSelectedId(null);
    setError("");
    requestJson(`/api/lineage/${encodeURIComponent(subjectId)}.json`, { signal: controller.signal })
      .then(setGraph)
      .catch((cause) => {
        if (cause.name !== "AbortError") setError(cause.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingGraph(false);
      });
    return () => controller.abort();
  }, [subjectId]);

  useEffect(() => {
    if (planReady) planRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [planReady]);

  const subject = subjects.find((item) => item.id === subjectId);
  const counts = useMemo(() => {
    const tally = {};
    for (const node of graph?.nodes ?? []) tally[stageOf(node.kind)] = (tally[stageOf(node.kind)] ?? 0) + 1;
    return tally;
  }, [graph]);

  return (
    <div className="forget-app">
      <a className="skip-link" href="#workspace">Skip to the demo</a>
      <header className="forget-header">
        <a className="forget-brand" href="/" aria-label="Forget Me For Real home">
          <span className="forget-mark" aria-hidden>F</span>
          <span><b>Forget Me For Real</b><small>Deletion lineage on Relate</small></span>
        </a>
        <nav className="header-nav" aria-label="Project">
          <a href={REPO} target="_blank" rel="noreferrer">Source on GitHub ↗</a>
          <span className="demo-badge"><i /> Synthetic data · dry run</span>
        </nav>
      </header>

      <main className="forget-main">
        <section className="intro">
          <div className="intro-copy">
            <span className="eyebrow">A deletion request is a graph problem</span>
            <h1>Find every copy.<br /><em>Follow every consequence.</em></h1>
            <p>
              “Delete my data” rarely means one row. It means the chart, the visit notes generated from it, the
              embeddings of those notes, the vector index that holds them, and the copilot that answers from them.
              This demo walks those relationships in an embedded Relate graph and turns them into a plan.
            </p>
          </div>
          <RelateReceipt graph={graph} loading={loadingGraph} />
        </section>

        <div className="forget-workspace" id="workspace">
          <section className="request-panel" aria-labelledby="request-title">
            <div className="panel-heading">
              <div><span className="step-number">01</span><h2 id="request-title">Choose a request</h2></div>
            </div>
            <label htmlFor="subject">Patient (Synthea synthetic)</label>
            <div className="select-wrap">
              <select id="subject" value={subjectId} onChange={(event) => setSubjectId(event.target.value)} disabled={loadingSubjects || !subjects.length}>
                {loadingSubjects && <option>Loading demo data…</option>}
                {subjects.map((item) => <option value={item.id} key={item.id}>{item.title}</option>)}
              </select>
            </div>
            {subject && <p className="request-copy">{subject.description}</p>}
            <ol className="stage-list" aria-label="What the traversal found">
              {STAGES.map(([kind, label, rel]) => (
                <li key={kind}>
                  <i className={`kind-swatch kind-${kind}`} />
                  <span>{label}<small>{rel}</small></span>
                  <b className="num">{graph ? counts[kind] ?? 0 : <span className="skeleton-dot" />}</b>
                </li>
              ))}
            </ol>
            <button className="primary-button" onClick={() => setPlanReady(true)} disabled={!graph || loadingGraph}>
              {loadingGraph ? "Tracing lineage…" : planReady ? "Plan ready below" : "Build deletion plan"} <span aria-hidden>{planReady ? "↓" : "→"}</span>
            </button>
          </section>

          <section className="graph-panel" aria-labelledby="graph-title">
            <div className="panel-heading">
              <div><span className="step-number">02</span><h2 id="graph-title">Lineage map</h2></div>
              <span className="graph-hint">Click any node to trace its blast radius</span>
            </div>
            {error ? <p className="error-message" role="alert">{error}</p> : null}
            <div className="graph-stage">
              {loadingGraph && (
                <div className="graph-skeleton" aria-label="Querying the Relate graph">
                  {[0, 1, 2, 3, 4].map((col) => (
                    <div key={col}>{Array.from({ length: [1, 4, 5, 4, 3][col] }, (_, row) => <span key={row} style={{ "--d": `${(col + row) * 70}ms` }} />)}</div>
                  ))}
                </div>
              )}
              {!loadingGraph && graph && <LineageGraph graph={graph} selectedId={selectedId} onSelect={setSelectedId} />}
              {!loadingGraph && !graph && !error && <p className="graph-placeholder">Waiting for the demo graph.</p>}
              {graph && selectedId && <Inspector graph={graph} nodeId={selectedId} onClose={() => setSelectedId(null)} />}
            </div>
            <div className="lineage-legend" aria-label="Graph legend">
              <span><i className="kind-swatch kind-subject" />subject</span>
              {STAGES.map(([kind, label]) => <span key={kind}><i className={`kind-swatch kind-${kind}`} />{label.toLowerCase()}</span>)}
            </div>
          </section>
        </div>

        {error && <p className="error-banner" role="alert">Could not load the Relate demo graph: {error}</p>}
        <div ref={planRef} className="plan-anchor">
          {planReady && graph && subject && <ActionPlan graph={graph} subject={subject} />}
        </div>
      </main>

      <footer className="forget-footer">
        <p><b>Important:</b> the graph shows only modeled lineage. The demo builds a dry-run plan; it does not delete data or prove that uninstrumented copies are gone.</p>
        <p>Patients from the public <a href="https://synthea.mitre.org/" target="_blank" rel="noreferrer">Synthea</a> sample · Graph by <a href="https://neo4j.com/" target="_blank" rel="noreferrer">Relate</a> · <a href={REPO} target="_blank" rel="noreferrer">Source</a></p>
      </footer>
    </div>
  );
}
