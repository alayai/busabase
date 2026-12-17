"use client";
import { Background, Controls, MarkerType, Position, ReactFlow, type Node } from "@xyflow/react";
import { changes, normalize, propsOf, type Model, type Row } from "busabase-core/ontology/model";
import { schemaGraph, rowGraph, explore, layout, edgeKey } from "busabase-core/ontology/explorer";
import type { Answer } from "busabase-core/ontology/query";
import { useState, useEffect, useMemo } from "react";
import { type Info, request } from "./client";
import { lookup, usePage, useGraph } from "./instance-picker";
import "@xyflow/react/dist/style.css";
import "./explorer.css";

export type Destination = {
  initial?: { concept: string; row?: Row };
  navigate: (step: number, concept: string, row?: Row) => void;
};
type Props = Destination & { info: Info };
export function Explorer(props: Props) {
  const { info } = props;
  const m = info.history.find((h) => h.version === info.model.active)?.body;
  if (!m) return <div className="on-empty">请先发布本体，再探索对象与实例。</div>;
  return <Published key={info.model.revision} {...props} m={m} />;
}
function Evidence({ info, row }: { info: Info; row: Row }) {
  const [reply, set] = useState<Answer>();
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!attempt) return;
    const ac = new AbortController();
    async function verify() {
      set(undefined);
      warn("");
      wait(true);
      const [fresh] = await lookup(info, [row.id], ac.signal);
      if (!fresh || fresh.head !== row.head) throw Error("记录已变化，请刷新后重新查看");
      const result = await request<Answer & { version: number }>(
        "query-ask",
        { id: info.model.id, intent: { root: row.id, evidence: true } },
        ac.signal,
      );
      if (result.version !== info.model.active) throw Error("发布版本已变化，请刷新");
      if (!ac.signal.aborted) set(result);
    }
    verify()
      .catch((e) => {
        if (!ac.signal.aborted) warn(e.message);
      })
      .finally(() => {
        if (!ac.signal.aborted) wait(false);
      });
    return () => ac.abort();
  }, [info, row, attempt]);
  return (
    <div className="ox-proof">
      <button type="button" disabled={busy} onClick={() => retry(attempt + 1)}>
        {busy ? "正在核验…" : "核验文档证据"}
      </button>
      {error && <p role="alert">{error}</p>}
      {reply && <p>{reply.message}</p>}
      {reply?.citations?.map((x) => (
        <article key={x.candidate}>
          <b>
            {x.conflict ? "存在冲突 · " : ""}
            {x.claim}
          </b>
          <blockquote>{x.text}</blockquote>
          <small>
            {x.document} · {x.chunk} · {x.start}–{x.end}
          </small>
        </article>
      ))}
    </div>
  );
}
function Published({ info, m, navigate, initial }: Props & { m: Model }) {
  const [instances, mode] = useState(!!initial?.row);
  const [type, choose] = useState(
    initial?.concept || m.concepts.find((c) => !c.abstract)?.id || "",
  );
  const [start, root] = useState(initial?.row?.id ?? ""),
    [selected, select] = useState(initial?.row?.id ?? initial?.concept ?? "");
  const [depth, level] = useState(1),
    [relation, filter] = useState(""),
    [direction, direct] = useState<"both" | "in" | "out">("both");
  const [search, find] = useState(""),
    [page, turn] = useState(0),
    [version, compare] = useState(0);
  const [epoch, reset] = useState(0);
  const paged = !!info.live.counts;
  const old = info.history.find((h) => h.version === version)?.body;
  const delta = useMemo(() => (old ? changes(old, m) : []), [m, old]);
  const list = usePage(info, instances ? type : "", search, page);
  const local = useGraph(info, type, instances ? start : "", depth);
  const counts = useMemo(
    () =>
      info.live.counts ??
      Object.fromEntries(
        m.concepts.map((c) => [c.id, info.live.rows.filter((r) => r.concept === c.id).length]),
      ),
    [m, info.live],
  );
  const schema = useMemo(() => schemaGraph(m, old, counts), [m, old, counts]);
  const records = paged ? (start ? local.data?.rows : list.data?.rows) : info.live.rows;
  const graph = useMemo(
    () => (instances ? rowGraph(m, records ?? []) : schema),
    [instances, schema, m, records],
  );
  const choices = useMemo(
    () =>
      !instances
        ? schema.nodes
        : paged
          ? rowGraph(m, list.data?.rows ?? []).nodes
          : graph.nodes.filter((n) => records?.some((r) => r.id === n.id && r.concept === type)),
    [schema, m, instances, paged, list.data, graph, records, type],
  );
  const matches =
    paged && instances ? choices : choices.filter((n) => n.search.includes(normalize(search)));
  const view = useMemo(
    () => explore(graph, start, depth, relation, direction),
    [graph, start, depth, relation, direction],
  );
  const points = useMemo(() => layout(view, start), [view, start]);
  const picked = view.nodes.find((n) => n.id === selected);
  const row = instances ? records?.find((r) => r.id === picked?.id) : undefined;
  const owner = row?.concept ?? picked?.id;
  const current = m.concepts.find((c) => c.id === owner);
  const concept = current ?? old?.concepts.find((c) => c.id === owner);
  const path = view.paths.get(selected) ?? [];
  const highlight = new Set(path.map(edgeKey));
  const names = new Map(view.nodes.map((n) => [n.id, n.label]));
  let cursor = start;
  const route = path.map((e) => {
    const reverse = cursor === e.to;
    cursor = reverse ? e.from : e.to;
    return (reverse ? e.inverse || "反向 " + e.label : e.label) + " → " + names.get(cursor);
  });
  const nodes: Node[] = view.nodes.map((n) => ({
    id: n.id,
    position: points.get(n.id)!,
    sourcePosition: Position.Right,
    targetPosition: Position.Left,
    className:
      "ox-node" + (n.id === picked?.id ? " ox-selected" : n.id === start ? " ox-start" : ""),
    data: {
      label: (
        <div data-change={n.change}>
          <small>
            {n.change ?? (instances ? (n.id === start ? "起点" : n.kind) : n.kind)}
            {!instances && n.change !== "删除" ? " · " + n.count + " 条" : ""}
          </small>
          <strong title={n.label}>{n.label}</strong>
        </div>
      ),
    },
  }));
  const edges = view.edges.map((e) => {
    const lit = highlight.has(edgeKey(e));
    const reverse = points.get(e.from)!.x > points.get(e.to)!.x;
    const color = lit
      ? "#006e64"
      : e.change === "删除"
        ? "#b54336"
        : e.change === "新增"
          ? "#087468"
          : e.change
            ? "#b57213"
            : "#81969d";
    const marker = { type: MarkerType.ArrowClosed, color };
    return {
      id: edgeKey(e),
      source: reverse ? e.to : e.from,
      target: reverse ? e.from : e.to,
      label: [e.change, e.label, e.many ? "1:N" : ""].filter(Boolean).join(" "),
      labelStyle: { fill: color, fontSize: 12 },
      markerStart: reverse ? marker : undefined,
      markerEnd: reverse ? undefined : marker,
      animated: lit,
      style: {
        stroke: color,
        strokeWidth: lit ? 3 : 1.5,
        strokeDasharray: e.change === "删除" ? "5 4" : undefined,
      },
    };
  });
  function focus(id: string) {
    const r = records?.find((r) => r.id === id);
    if (r && r.concept !== type) {
      choose(r.concept);
      find("");
      turn(0);
    }
    root(id);
    select(id);
  }
  function switchMode(on: boolean, target = type) {
    mode(on);
    choose(target);
    root("");
    select("");
    find("");
    filter("");
    direct("both");
    level(1);
    turn(0);
  }
  const error = list.error || local.error;
  const signature = JSON.stringify([
    epoch,
    instances,
    start,
    version,
    depth,
    direction,
    relation,
    view.nodes.map((n) => n.id),
  ]);
  return (
    <section className="on-content ox">
      <div className="on-heading">
        <div>
          <h2>关系图谱</h2>
          <p>发布版 v{info.model.active} · 单击查看详情，双击从此处展开</p>
        </div>
        <div className="on-line">
          <button
            type="button"
            className={!instances ? "current" : ""}
            onClick={() => switchMode(false)}
          >
            模型图
          </button>
          <button
            type="button"
            className={instances ? "current" : ""}
            onClick={() => switchMode(true)}
          >
            实例图
          </button>
          {instances ? (
            <select
              aria-label="起点对象"
              value={type}
              onChange={(e) => switchMode(true, e.target.value)}
            >
              {m.concepts
                .filter((c) => !c.abstract)
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
            </select>
          ) : (
            <select
              aria-label="对比版本"
              value={version}
              onChange={(e) => {
                compare(+e.target.value);
                switchMode(false);
              }}
            >
              <option value={0}>当前版本</option>
              {info.history
                .filter((v) => v.version !== info.model.active)
                .map((v) => (
                  <option key={v.version} value={v.version}>
                    对比 v{v.version}
                  </option>
                ))}
            </select>
          )}
        </div>
      </div>
      <div className="on-card ox-bar">
        <input
          aria-label="搜索图谱"
          placeholder={instances ? "搜索业务键或属性" : "搜索对象、属性或关系"}
          value={search}
          onChange={(e) => {
            find(e.target.value);
            turn(0);
          }}
          maxLength={160}
        />
        <select aria-label="图谱起点" value={start} onChange={(e) => focus(e.target.value)}>
          <option value="">{matches.length ? "选择起点" : "无匹配"}</option>
          {start && !matches.some((n) => n.id === start) && (
            <option value={start}>{names.get(start) ?? "已选择"}</option>
          )}
          {matches.map((n) => (
            <option key={n.id} value={n.id}>
              {n.label}
            </option>
          ))}
        </select>
        {instances && paged && list.data && list.data.total > 50 && (
          <>
            <button type="button" disabled={!page} onClick={() => turn(page - 1)}>
              上页
            </button>
            <span>
              {page + 1}/{Math.ceil(list.data.total / 50)}
            </span>
            <button
              type="button"
              disabled={(page + 1) * 50 >= list.data.total}
              onClick={() => turn(page + 1)}
            >
              下页
            </button>
          </>
        )}
        <select aria-label="关系类型" value={relation} onChange={(e) => filter(e.target.value)}>
          <option value="">全部关系</option>
          {(instances ? m.relations : schema.edges).map((r) => (
            <option key={r.id} value={r.id}>
              {r.label}
            </option>
          ))}
        </select>
        <select
          aria-label="展开方向"
          disabled={!start}
          value={direction}
          onChange={(e) => direct(e.target.value as typeof direction)}
        >
          <option value="both">双向</option>
          <option value="out">正向</option>
          <option value="in">反向</option>
        </select>
        <select
          aria-label="展开层数"
          disabled={!start}
          value={depth}
          onChange={(e) => level(+e.target.value)}
        >
          {[1, 2, 3].map((i) => (
            <option key={i} value={i}>
              {i} 跳
            </option>
          ))}
        </select>
        <button type="button" onClick={() => reset(epoch + 1)}>
          自动布局
        </button>
        <button type="button" onClick={() => switchMode(instances)}>
          重置范围
        </button>
      </div>
      <div className="ox-work">
        <div className="ox-map">
          {nodes.length > 0 ? (
            <ReactFlow
              key={signature}
              defaultNodes={nodes}
              edges={edges}
              nodesConnectable={false}
              deleteKeyCode={null}
              onNodeClick={(_, n) => select(n.id)}
              onNodeDoubleClick={(_, n) => focus(n.id)}
              fitView
              fitViewOptions={{ padding: 0.14, maxZoom: 1.25 }}
              minZoom={0.04}
              zoomOnDoubleClick={false}
            >
              <Background gap={18} />
              <Controls showInteractive={false} />
            </ReactFlow>
          ) : (
            <div className="on-empty">
              {error || (!records && instances ? "读取中…" : "当前范围内没有可见节点")}
            </div>
          )}
        </div>
        <aside className="on-card">
          <div className="on-line">
            <strong>
              {nodes.length} 个节点 · {edges.length} 条关系
            </strong>
          </div>
          {error && <p role="alert">{error}</p>}
          {paged && instances && !start && <p>仅显示当前页。选择起点可跨页查找邻居。</p>}
          {(view.more || local.data?.truncated) && (
            <p role="status">
              仅展示部分结果，画布最多显示 60 个节点和 120 条关系。请缩小范围或更换起点。
            </p>
          )}
          <select
            aria-label="定位节点"
            value={picked?.id ?? ""}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">选择节点查看详情</option>
            {view.nodes.map((n) => (
              <option key={n.id} value={n.id}>
                {n.label}
              </option>
            ))}
          </select>
          {picked && concept && (
            <>
              <h3>{picked.label}</h3>
              {!!route.length && (
                <p className="ox-path">
                  {names.get(start)} → {route.join(" → ")}
                </p>
              )}
              {propsOf(current ? m : old!, concept).map((p) => (
                <div className="ox-attr" key={p.id}>
                  <span>
                    {p.label}
                    {p.key ? " · 键" : ""}
                  </span>
                  <b>
                    {row ? String(row.values[p.id] ?? "—") : p.kind} {p.unit}
                  </b>
                </div>
              ))}
              <div className="on-line">
                <button type="button" onClick={() => focus(picked.id)}>
                  从这里展开
                </button>
                {current && !current.abstract && !instances && (
                  <button type="button" onClick={() => switchMode(true, current.id)}>
                    查看实例图
                  </button>
                )}
                {current && !current.abstract && (
                  <button type="button" onClick={() => navigate(9, current.id, row)}>
                    打开业务应用
                  </button>
                )}
                {row && (
                  <button type="button" onClick={() => navigate(7, row.concept, row)}>
                    以此为起点问答
                  </button>
                )}
              </div>
              {view.edges
                .filter((e) => e.from === selected || e.to === selected)
                .map((e) => {
                  const reverse = e.to === selected,
                    other = reverse ? e.from : e.to;
                  return (
                    <button
                      type="button"
                      className="on-path"
                      key={edgeKey(e)}
                      onClick={() => select(other)}
                    >
                      {reverse ? e.inverse || "反向 " + e.label : e.label} → {names.get(other)}
                    </button>
                  );
                })}
              {row && <Evidence key={row.id} info={info} row={row} />}
            </>
          )}
          {!instances && old && (
            <details open>
              <summary>版本影响 · {delta.length} 项</summary>
              {delta.map((d) => (
                <p key={d.id}>
                  {!d.next ? "删除" : !d.prev ? "新增" : "修改"} · {d.label} · {d.impact}{" "}
                  {d.affected.join("、")}
                </p>
              ))}
            </details>
          )}
        </aside>
      </div>
    </section>
  );
}
