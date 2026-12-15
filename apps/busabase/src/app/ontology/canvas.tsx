"use client";
import {
  applyNodeChanges,
  Background,
  Controls,
  Handle,
  MarkerType,
  type Node,
  type NodeProps,
  Position,
  ReactFlow,
} from "@xyflow/react";
import { type Model, propsOf } from "busabase-core/ontology/model";
import { Box, KeyRound, Layers } from "lucide-react";
import { useState } from "react";
import "@xyflow/react/dist/style.css";
import { kinds } from "./templates";

type Card = Node<
  {
    title: string;
    properties: { id: string; name: string; key: boolean; kind: string }[];
    active: boolean;
    bound: boolean;
  },
  "concept"
>;
function ConceptNode({ data }: NodeProps<Card>) {
  return (
    <div className={"on-node " + (data.active ? "selected" : "")}>
      <Handle type="target" position={Position.Left} />
      <div className="on-node-title">
        <Box size={16} />
        {data.title}
        <small>{data.bound ? "已绑定" : "对象"}</small>
      </div>
      {data.properties.map((p) => (
        <div key={p.id} className="on-node-row">
          {p.key && <KeyRound size={12} />}
          {p.name}
          <small>{p.kind}</small>
        </div>
      ))}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const nodeTypes = { concept: ConceptNode };
export function Canvas({
  model,
  select,
  current,
  connect,
  scope,
  locked,
}: {
  model: Model;
  select: (id: string) => void;
  current: string;
  connect: (a: string, b: string) => void;
  scope: string;
  locked: boolean;
}) {
  const key = "ont.layout." + scope;
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>(() =>
    JSON.parse(localStorage.getItem(key) || "{}"),
  );
  const [epoch, setEpoch] = useState(0);
  const [limit, expand] = useState(20);
  const chosen = model.relations.find((r) => r.id === current);
  const visible = new Set([
    ...model.concepts.slice(0, limit).map((c) => c.id),
    current,
    chosen?.from,
    chosen?.to,
  ]);
  const nodes: Card[] = model.concepts
    .filter((c) => visible.has(c.id))
    .map((c, i) => ({
      type: "concept",
      id: c.id,
      position: positions[c.id] ?? {
        x: (i % (model.concepts.length > 20 ? 5 : 2)) * 345,
        y:
          Math.floor(i / (model.concepts.length > 20 ? 5 : 2)) *
          Math.max(
            255,
            110 + Math.max(...model.concepts.map((c) => propsOf(model, c).length)) * 29,
          ),
      },
      data: {
        title: c.label,
        active: c.id === current,
        bound: !!c.base,
        properties: propsOf(model, c).map((p) => ({
          id: p.id,
          name: p.label,
          key: p.key,
          kind: kinds[p.kind],
        })),
      },
    }));
  const edges = model.relations
    .filter((r) => visible.has(r.from) && visible.has(r.to))
    .map((r) => ({
      id: r.id,
      source: r.from,
      target: r.to,
      label: r.label + " · " + (r.oneToOne ? "1:1" : r.many ? "N:N" : "N:1"),
      markerEnd: { type: MarkerType.ArrowClosed, color: "#377e75" },
      style: { stroke: r.id === current ? "#e57b37" : "#439689", strokeWidth: 2 },
      labelStyle: { fill: "#124f44", fontSize: 12 },
      labelBgStyle: { fill: "#e8f5f1" },
      labelBgBorderRadius: 5,
    }));
  return (
    <div className="on-canvas">
      <ReactFlow
        key={
          epoch +
          "-" +
          model.concepts.length +
          "-" +
          limit +
          (model.concepts.length > 20 ? current : "")
        }
        onlyRenderVisibleElements={model.concepts.length > 20}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        fitView
        fitViewOptions={{ padding: 0.22, maxZoom: 1.15 }}
        minZoom={0.1}
        nodesConnectable={!locked}
        deleteKeyCode={null}
        onNodesChange={(changes) => {
          if (!changes.some((c) => c.type === "position")) return;
          const next = Object.fromEntries(
            applyNodeChanges(changes, nodes).map((n) => [n.id, n.position]),
          );
          setPositions(next);
          localStorage.setItem(key, JSON.stringify(next));
        }}
        onConnect={(e) => connect(e.source, e.target)}
        onNodeClick={(_, n) => select(n.id)}
        onEdgeClick={(_, e) => select(e.id)}
      >
        <Background color="#b3c9c5" gap={20} />
        <Controls showInteractive={false} />
      </ReactFlow>
      {nodes.length < model.concepts.length && (
        <button
          type="button"
          className="outline"
          style={{ position: "absolute", top: 12, left: 12, zIndex: 5 }}
          onClick={() => expand(limit + 20)}
        >
          <Layers size={15} />
          展开更多 · {nodes.length}/{model.concepts.length}
        </button>
      )}
      <button
        type="button"
        className="on-reset"
        onClick={() => {
          localStorage.removeItem(key);
          setPositions({});
          setEpoch(epoch + 1);
        }}
      >
        重排布局
      </button>
    </div>
  );
}
