import { useMemo } from "react";
import { ReactFlow, Background, Controls, Position, MarkerType } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";

const W = 200, H = 46;
const PRIORITY = { ontology: 0, annotation: 1, shared: 2, disease: 3, patient: 4 };
const pct = (f) => (f == null ? "" : `${Math.round(f * 100)}%`);

// Patient term -> (is a)* -> shared ancestor -> (includes)* -> disease's annotated term -> disease.
function build(paths, disease) {
  const nodes = new Map(), edges = new Map();
  const node = (id, label, kind, extra = {}) => {
    const n = nodes.get(id);
    if (!n || PRIORITY[kind] > PRIORITY[n.kind]) nodes.set(id, { id, label, kind, ...extra });
  };
  const edge = (source, target, kind, label) => edges.set(`${source}>${target}`, { source, target, kind, label });

  node(disease.id, disease.name, "disease");
  for (const p of paths) {
    node(p.qid, p.query, "patient", { unexplained: !p.via });
    if (!p.via) continue;
    p.up.forEach((n, i) => i && (node(n.id, n.name, "ontology"), edge(p.up[i - 1].id, n.id, "isa", "is a")));
    const t = p.up[p.up.length - 1];
    node(t.id, t.name, "shared");
    p.down.forEach((n, i) => {
      if (!i) return;
      const last = i === p.down.length - 1;
      if (!last) node(n.id, n.name, i === p.down.length - 2 ? "annotation" : "ontology");
      edge(p.down[i - 1].id, last ? disease.id : n.id, last ? "seen" : "includes", last ? pct(p.frequency) || "seen in" : "includes");
    });
  }

  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: "LR", nodesep: 12, ranksep: 70 });
  g.setDefaultEdgeLabel(() => ({}));
  for (const n of nodes.values()) g.setNode(n.id, { width: W, height: H });
  for (const e of edges.values()) g.setEdge(e.source, e.target);
  dagre.layout(g);

  return {
    nodes: [...nodes.values()].map((n) => {
      const { x, y } = g.node(n.id);
      return {
        id: n.id,
        position: { x: x - W / 2, y: y - H / 2 },
        type: n.kind === "patient" ? "input" : n.kind === "disease" ? "output" : "default",
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        className: `zt-node zt-${n.kind}${n.unexplained ? " zt-unexplained" : ""}`,
        data: { label: <div title={n.id}><b>{n.label}</b><small>{n.id}</small></div> },
      };
    }),
    edges: [...edges.values()].map((e) => ({
      id: `${e.source}>${e.target}`,
      source: e.source,
      target: e.target,
      label: e.label,
      className: `zt-edge zt-${e.kind}`,
      animated: e.kind === "seen",
      markerEnd: { type: MarkerType.ArrowClosed },
    })),
  };
}

export default function PathGraph({ paths, disease }) {
  const { nodes, edges } = useMemo(() => build(paths, disease), [paths, disease]);
  return (
    <div className="flow" role="img" aria-label={`Graph of how the patient's findings connect to ${disease.name}`}>
      <ReactFlow key={disease.id + paths.length} forceColorMode="light" nodes={nodes} edges={edges} fitView fitViewOptions={{ padding: 0.06, maxZoom: 1.3 }} minZoom={0.2} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}>
        <Background gap={18} size={1} />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
