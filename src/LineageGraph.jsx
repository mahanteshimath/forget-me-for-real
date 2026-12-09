import { useMemo } from "react";
import { Background, Controls, MarkerType, Position, ReactFlow } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import dagre from "@dagrejs/dagre";

const WIDTH = 190;
const HEIGHT = 72;
const EDGE_LABELS = {
  HAS_RECORD: "owns",
  DERIVED_INTO: "derived into",
  STORED_IN: "stored in",
  CONSUMED_BY: "used by",
  READ_BY: "read by",
};

// Everything upstream and downstream of the selected node, within the returned paths.
export function reach(graph, id, upstream = true) {
  const lit = new Set(id ? [id] : []);
  const walk = (from, to) => {
    const stack = [id];
    while (stack.length) {
      const current = stack.pop();
      for (const edge of graph.edges) {
        if (edge[from] === current && !lit.has(edge[to])) { lit.add(edge[to]); stack.push(edge[to]); }
      }
    }
  };
  if (id) { walk("from", "to"); if (upstream) walk("to", "from"); }
  return lit;
}

function layout(graph) {
  const flow = new dagre.graphlib.Graph();
  flow.setGraph({ rankdir: "LR", nodesep: 10, ranksep: 64, marginx: 16, marginy: 16 });
  flow.setDefaultEdgeLabel(() => ({}));
  for (const node of graph.nodes) flow.setNode(node.id, { width: WIDTH, height: HEIGHT });
  for (const edge of graph.edges) flow.setEdge(edge.from, edge.to);
  dagre.layout(flow);

  return {
    nodes: graph.nodes.map((node) => {
      const { x, y } = flow.node(node.id);
      return {
        id: node.id,
        position: { x: x - WIDTH / 2, y: y - HEIGHT / 2 },
        type: node.kind === "subject" ? "input" : node.kind === "consumer" ? "output" : "default",
        sourcePosition: Position.Right,
        targetPosition: Position.Left,
        className: `lineage-node lineage-${node.kind} action-${node.actionCode}${node.shared ? " is-shared" : ""}${node.status ? " is-restricted" : ""}`,
        data: {
          label: (
            <div title={node.description}>
              <span>{node.shared ? "shared chunk" : node.status ?? node.kind}</span>
              <b>{node.title}</b>
              <small>{node.system}</small>
            </div>
          ),
        },
      };
    }),
    edges: graph.edges.map((edge) => ({
      id: `${edge.from}:${edge.type}:${edge.to}`,
      source: edge.from,
      target: edge.to,
      label: EDGE_LABELS[edge.type] ?? edge.type,
      className: `lineage-edge edge-${edge.type.toLowerCase()}`,
      markerEnd: { type: MarkerType.ArrowClosed },
    })),
  };
}

export default function LineageGraph({ graph, selectedId, onSelect, missed = new Set() }) {
  const elements = useMemo(() => layout(graph), [graph]);
  const lit = useMemo(() => reach(graph, selectedId), [graph, selectedId]);
  const nodes = useMemo(() => elements.nodes.map((node) => ({
    ...node,
    className: `${node.className}${missed.has(node.id) ? " is-missed" : ""}${selectedId ? (node.id === selectedId ? " is-selected" : lit.has(node.id) ? " is-lit" : " is-dim") : ""}`,
  })), [elements, lit, selectedId, missed]);
  const edges = useMemo(() => elements.edges.map((edge) => {
    const on = selectedId && lit.has(edge.source) && lit.has(edge.target);
    const gone = missed.has(edge.target);
    return { ...edge, animated: Boolean(on), className: `${edge.className}${gone ? " is-missed" : ""}${selectedId ? (on ? " is-lit" : " is-dim") : ""}` };
  }), [elements, lit, selectedId, missed]);

  return (
    <div className="lineage-flow" role="region" aria-label="Modeled data lineage from the selected subject to derived records, stores, and consuming services">
      <ReactFlow
        key={graph.nodes.map((node) => node.id).join(":")}
        forceColorMode="light"
        nodes={nodes}
        edges={edges}
        onNodeClick={(_, node) => onSelect(node.id === selectedId ? null : node.id)}
        onPaneClick={() => onSelect(null)}
        fitView
        fitViewOptions={{ padding: 0.06, maxZoom: 1.1 }}
        minZoom={0.15}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        proOptions={{ hideAttribution: true }}
      >
        <Background gap={20} size={1.2} color="#d6cfc2" />
        <Controls showInteractive={false} position="top-right" />
      </ReactFlow>
    </div>
  );
}
