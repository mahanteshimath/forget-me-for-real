import { useEffect, useMemo, useRef, useState } from "react";
import PathGraph from "./PathGraph.jsx";
import published from "./examples.json";

const post = (url, body) =>
  fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
const pct = (f) => (f == null ? "frequency n/a" : `${Math.round(f * 100)}%`);
const monarch = (id) => `https://monarchinitiative.org/${id}`;
const MODES = { "Autosomal dominant inheritance": "AD", "Autosomal recessive inheritance": "AR", "X-linked recessive inheritance": "XLR", "X-linked dominant inheritance": "XLD", "X-linked inheritance": "XL", "Mitochondrial inheritance": "Mito", "Somatic mutation": "Somatic" };

// A textbook presentation, then held-out published patients from phenopacket-store (src/examples.json),
// each with the diagnosis confirmed in the paper.
const EXAMPLES = [
  {
    label: "Tall, long fingers, dislocated lenses",
    source: "Textbook presentation",
    present: [
      { id: "HP:0001166", name: "Arachnodactyly" },
      { id: "HP:0001083", name: "Ectopia lentis" },
      { id: "HP:0002616", name: "Aortic root aneurysm" },
      { id: "HP:0000098", name: "Tall stature" },
      { id: "HP:0000767", name: "Pectus excavatum" },
    ],
  },
  ...published,
];

function SymptomSearch({ onAdd }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState({ text: "", hits: [] });
  const [active, setActive] = useState(0);
  const pending = useRef(null); // Enter pressed before this text's results arrived: { absent }
  const hits = found.hits;
  const pick = (h, absent = false) => (onAdd(h, absent), setText(""), setFound({ text: "", hits: [] }), (pending.current = null));
  useEffect(() => {
    if (text.trim().length < 2) return setFound({ text, hits: [] });
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?text=${encodeURIComponent(text)}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((h) => (pending.current && h.length ? pick(h[0], pending.current.absent) : (setFound({ text, hits: h }), setActive(0))), () => {});
    }, 120);
    return () => (clearTimeout(t), ctl.abort());
  }, [text]);
  const onKey = (e) => {
    if (e.key === "ArrowDown") (setActive((a) => Math.min(a + 1, hits.length - 1)), e.preventDefault());
    else if (e.key === "ArrowUp") (setActive((a) => Math.max(a - 1, 0)), e.preventDefault());
    else if (e.key === "Enter" && found.text === text && hits[active]) pick(hits[active], e.shiftKey);
    else if (e.key === "Enter" && text.trim().length >= 2) pending.current = { absent: e.shiftKey };
    else if (e.key === "Escape") setFound({ text, hits: [] });
  };
  return (
    <div className="search">
      <label htmlFor="symptom">Add a finding</label>
      <input
        id="symptom" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} autoComplete="off"
        placeholder="e.g. seizure, long fingers, short stature…" role="combobox" aria-expanded={hits.length > 0} aria-controls="hits"
        aria-activedescendant={hits[active] ? `hit-${hits[active].id}` : undefined}
      />
      {hits.length > 0 && (
        <ul id="hits" role="listbox" className="hits">
          {hits.map((h, i) => (
            <li key={h.id} id={`hit-${h.id}`} role="option" aria-selected={i === active} className={i === active ? "active" : ""} onMouseEnter={() => setActive(i)}>
              <button className="hit-main" onClick={() => pick(h)}>
                <b>{h.name}</b>
                <small>{h.id}{h.synonyms?.length ? ` · ${h.synonyms.join(", ")}` : ""}</small>
              </button>
              <button className="hit-absent" title="Record as NOT present" onClick={() => pick(h, true)}>absent</button>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">Enter adds as present · Shift+Enter records it as absent</p>
    </div>
  );
}

function Chips({ items, kind, onRemove, onToggle }) {
  if (!items.length) return null;
  return (
    <ul className={`chips ${kind}`} aria-label={kind === "present" ? "Present findings" : "Absent findings"}>
      {items.map((t) => (
        <li key={t.id}>
          <button className="chip-label" title={`Move to ${kind === "present" ? "absent" : "present"}`} onClick={() => onToggle(t)}>{kind === "absent" && "no "}{t.name}</button>
          <button className="chip-x" aria-label={`Remove ${t.name}`} onClick={() => onRemove(t)}>×</button>
        </li>
      ))}
    </ul>
  );
}

export default function App() {
  const [present, setPresent] = useState([]);
  const [absent, setAbsent] = useState([]);
  const [result, setResult] = useState(null);
  const [selected, setSelected] = useState(null);
  const [explain, setExplain] = useState(null);
  const [skip, setSkip] = useState(0);
  const [meta, setMeta] = useState(null);
  const [example, setExample] = useState(null);
  const ids = (l) => l.map((t) => t.id);

  useEffect(() => void fetch("/api/meta").then((r) => r.json()).then(setMeta), []);

  useEffect(() => {
    setSkip(0);
    if (!present.length) return setResult(null), setSelected(null);
    post("/api/diagnose", { present: ids(present), absent: ids(absent) }).then((r) => {
      setResult(r);
      setSelected((s) => (r.ranked?.some((d) => d.id === s?.id) ? s : r.ranked?.[0] ?? null));
    });
  }, [present, absent]);

  useEffect(() => {
    if (!selected) return setExplain(null);
    post("/api/explain", { present: ids(present), disease: selected.id }).then(setExplain);
  }, [selected, present]);

  const add = (t, isAbsent) => {
    const term = { id: t.id, name: t.name };
    const [into, from] = isAbsent ? [setAbsent, setPresent] : [setPresent, setAbsent];
    from((l) => l.filter((x) => x.id !== t.id));
    into((l) => (l.some((x) => x.id === t.id) ? l : [...l, term]));
  };
  const remove = (t) => (setPresent((l) => l.filter((x) => x.id !== t.id)), setAbsent((l) => l.filter((x) => x.id !== t.id)));

  // OMIM and Orphanet often describe the same disease: show it once, with both ids.
  const ranked = useMemo(() => {
    const byName = new Map();
    for (const d of result?.ranked ?? []) {
      const k = d.name.toLowerCase();
      const seen = byName.get(k);
      if (!seen) byName.set(k, { ...d, alsoIds: [] });
      else (seen.alsoIds.push(d.id), seen.inheritance?.length || (seen.inheritance = d.inheritance));
    }
    return [...byName.values()];
  }, [result]);
  const top = ranked[0]?.score || 1;
  const question = result?.next?.[skip];
  const bench = meta?.benchmark?.test;
  const count = (l) => meta?.counts?.find((c) => c.label === l)?.n?.toLocaleString();

  return (
    <div className="app">
      <header>
        <div className="brand">
          <span className="logo" aria-hidden>🦓</span>
          <div>
            <h1>ZebraTrail</h1>
            <p>Follow the graph from a patient's findings to the rare diseases that explain them, and see the path behind every match.</p>
          </div>
        </div>
        {meta && (
          <dl className="stats">
            <div><dt>phenotypes</dt><dd>{count("Phenotype")}</dd></div>
            <div><dt>diseases</dt><dd>{count("Disease")}</dd></div>
            <div><dt>genes</dt><dd>{count("Gene")}</dd></div>
            {bench && <div className="bench" title={`Held-out published cases from phenopacket-store, ranked against ${meta.benchmark.data.rankedAgainst}`}><dt>top-10 on {bench.ontologyGraph.n.toLocaleString()} real cases</dt><dd>{bench.ontologyGraph.top10}% <small>vs {bench.exactMatchOnly.top10}% exact-match</small></dd></div>}
          </dl>
        )}
      </header>

      <main>
        <section className="patient" aria-label="Patient">
          <h2>Patient</h2>
          <SymptomSearch onAdd={add} />
          <Chips items={present} kind="present" onRemove={remove} onToggle={(t) => add(t, true)} />
          <Chips items={absent} kind="absent" onRemove={remove} onToggle={(t) => add(t, false)} />
          {!present.length && (
            <div className="examples">
              <h3>Try an example</h3>
              {EXAMPLES.map((ex) => (
                <button key={ex.label + ex.source} onClick={() => (setAbsent([]), setPresent(ex.present), setExample(ex.target ? ex : null))}>
                  <b>{ex.label}</b>
                  <small>{ex.source}</small>
                </button>
              ))}
            </div>
          )}
          {present.length > 0 && <button className="link" onClick={() => (setPresent([]), setAbsent([]), setExample(null))}>Clear patient</button>}

          {question && (
            <div className="card question">
              <h3>Best next question</h3>
              <p className="q">Does the patient have <b>{question.name}</b>?</p>
              <p className="why">It splits the current top candidates: typical in {question.diseases.slice(0, 3).join(", ")}{question.diseases.length > 3 ? ` and ${question.diseases.length - 3} more` : ""}, but not in the rest.</p>
              <div className="actions">
                <button className="yes" onClick={() => add(question, false)}>Yes</button>
                <button className="no" onClick={() => add(question, true)}>No</button>
                <button onClick={() => setSkip((s) => s + 1)}>Skip</button>
              </div>
            </div>
          )}

          {result?.genes?.length > 0 && (
            <div className="card">
              <h3>Suggested gene panel</h3>
              <ul className="genes">
                {result.genes.map((g) => (
                  <li key={g.id} title={g.diseases.join(", ")}>
                    <a href={`https://www.ncbi.nlm.nih.gov/gene/${g.id.split(":")[1]}`} target="_blank" rel="noreferrer">{g.gene}</a>
                    <span className="bar"><i style={{ width: `${Math.max(4, g.weight * 100)}%` }} /></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="differential" aria-label="Differential diagnosis">
          <h2>Differential {result?.ms != null && <small>{result.ms} ms in Relate</small>}</h2>
          {!present.length && <p className="empty">Add findings or pick an example. Findings are matched through the Human Phenotype Ontology graph: a patient's "focal motor seizure" fully matches a disease annotated with "Seizure", because the graph knows one is a kind of the other.</p>}
          {example && result && (() => {
            const at = ranked.findIndex((d) => d.id === example.target.id || d.alsoIds.includes(example.target.id));
            return (
              <p className="verdict">
                Diagnosis confirmed in the paper ({example.source.split(" · ")[0]}): <b>{example.target.label}</b> ({example.target.gene}) —{" "}
                {at >= 0 ? <>ranked <b>#{at + 1}</b> here</> : "not in the top 20"}; exact term matching ranks it {typeof example.exactRank === "number" ? `#${example.exactRank}` : example.exactRank}.
              </p>
            );
          })()}
          <ol className="ranked">
            {ranked.map((d, i) => {
              const explained = d.qBest.filter((x) => x > 0).length;
              return (
                <li key={d.id}>
                  <button className={selected?.id === d.id ? "selected" : ""} onClick={() => setSelected(d)} aria-pressed={selected?.id === d.id}>
                    <span className="rank">{i + 1}</span>
                    <span className="name">
                      <b>{d.name}</b>
                      <small>
                        {[d.id, ...d.alsoIds].join(" · ")}
                        {d.inheritance?.length > 0 && ` · ${d.inheritance.map((m) => MODES[m] ?? m).join("/")}`}
                        {` · explains ${explained}/${d.qBest.length}`}
                        {d.conflict && <em className="warn"> · known NOT to show one of these findings</em>}
                        {d.penalty > 0 && <em className="warn"> · usually has an absent finding</em>}
                      </small>
                    </span>
                    <span className="bar"><i style={{ width: `${Math.max(3, (d.score / top) * 100)}%` }} /></span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="explain" aria-label="Why this disease">
          {selected && explain ? (
            <>
              <h2>
                Why <a href={monarch(selected.id)} target="_blank" rel="noreferrer">{selected.name}</a>
              </h2>
              <PathGraph paths={explain.paths} disease={selected} />
              <ul className="legend" aria-hidden>
                <li className="zt-patient">patient finding</li><li className="zt-shared">shared ancestor</li><li className="zt-annotation">disease annotation</li><li className="zt-disease">disease</li>
              </ul>
              <ul className="receipts">
                {explain.paths.map((p) => (
                  <li key={p.qid} className={p.via ? "" : "miss"}>
                    {p.via ? (
                      p.sibling ? (
                        <>
                          <b>{p.query}</b> and <b>{p.annotation}</b> are both kinds of <b>{p.via}</b> — partial credit, seen in {pct(p.frequency)} of patients
                        </>
                      ) : (
                        <>
                          <b>{p.query}</b>
                          {p.via !== p.query && <> is a kind of <b>{p.via}</b></>}
                          {p.annotation !== p.via && <>, which includes <b>{p.annotation}</b></>}
                          {" "}— seen in {pct(p.frequency)} of patients
                        </>
                      )
                    ) : (
                      <><b>{p.query}</b> is not explained by this disease</>
                    )}
                  </li>
                ))}
              </ul>
              {explain.missing.length > 0 && (
                <div className="card">
                  <h3>Usually present, not yet recorded</h3>
                  <ul className="missing">
                    {explain.missing.map((m) => (
                      <li key={m.id}>
                        <span>{m.name} <small>{pct(m.frequency)}</small></span>
                        <button className="yes" aria-label={`${m.name} present`} onClick={() => add(m, false)}>has it</button>
                        <button className="no" aria-label={`${m.name} absent`} onClick={() => add(m, true)}>absent</button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <p className="empty">Select a disease to see the graph path behind its score.</p>
          )}
        </section>
      </main>

      <footer>
        {meta && (
          <details>
            <summary>Show the Cypher</summary>
            <p>Every answer above comes from these statements, run in-process on the single-file Relate store <code>data/hpo.rl</code>. Try them yourself: <code>relate --database data/hpo.rl --read-only</code></p>
            {Object.entries(meta.cypher).map(([k, v]) => (
              <div key={k}><h4>{k}</h4><pre>{v.trim()}</pre></div>
            ))}
          </details>
        )}
        <p className="disclaimer">Research and education tool, not medical advice. Data: Human Phenotype Ontology and HPO annotations (hpo.jax.org), phenopacket-store (Monarch Initiative).</p>
      </footer>
    </div>
  );
}
