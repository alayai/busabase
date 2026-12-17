import { changes, idsOf, normalize, propsOf, type Model, type Row } from "./model";
import { reference } from "./query";

type Mark = { change?: "新增" | "修改" | "删除" };
export type Vertex = Mark & {
  id: string;
  label: string;
  kind: string;
  search: string;
  count: number;
};
export type Arc = Mark & {
  from: string;
  to: string;
  id: string;
  label: string;
  inverse: string;
  many: boolean;
};
export type Graph = { nodes: Vertex[]; edges: Arc[] };
export function schemaGraph(m: Model, old?: Model, counts?: Record<string, number>): Graph {
  const delta = old ? changes(old, m) : [];
  const changed = new Set(delta.flatMap((d) => [d.id, d.owner]));
  const mark = (id: string): Mark => {
    const change = delta.find((d) => d.id === id);
    if (change && !change.next) return { change: "删除" };
    if (change && !change.prev) return { change: "新增" };
    return changed.has(id) ? { change: "修改" } : {};
  };
  const concepts = [
    ...m.concepts,
    ...(old?.concepts ?? []).filter((c) => !m.concepts.some((x) => x.id === c.id)),
  ];
  const relations = [
    ...m.relations,
    ...(old?.relations ?? []).filter((r) => !m.relations.some((x) => x.id === r.id)),
  ];
  return {
    nodes: concepts.map((c) => ({
      id: c.id,
      label: c.label,
      kind: c.abstract ? "抽象对象" : "业务对象",
      count: counts?.[c.id] ?? 0,
      ...mark(c.id),
      search: normalize(
        [
          c.label,
          c.aliases,
          ...propsOf(m.concepts.includes(c) ? m : old!, c).map((p) => p.label),
          ...relations
            .filter((r) => r.from === c.id || r.to === c.id)
            .flatMap((r) => [r.label, r.inverse]),
        ].join(" "),
      ),
    })),
    edges: relations.map(({ from, to, id, label, inverse, many }) => ({
      from,
      to,
      id,
      label,
      inverse,
      many,
      ...mark(id),
    })),
  };
}
export function rowGraph(m: Model, rows: Row[]): Graph {
  const visible = new Map(rows.map((r) => [r.id, r.concept]));
  const types = new Map(m.concepts.map((c) => [c.id, c]));
  const edges: Arc[] = [];
  const nodes: Vertex[] = [];
  for (const r of rows) {
    const c = types.get(r.concept);
    if (!c) continue;
    const label = reference(m, r).label;
    nodes.push({
      id: r.id,
      label,
      kind: c.label,
      search: normalize([label, c.aliases, ...propsOf(m, c).map((p) => r.values[p.id])].join(" ")),
      count: 0,
    });
    for (const rel of m.relations.filter((x) => x.from === c.id)) {
      for (const to of new Set(idsOf(r.values[rel.id])))
        if (visible.get(to) === rel.to)
          edges.push({
            from: r.id,
            to,
            id: rel.id,
            label: rel.label,
            inverse: rel.inverse,
            many: rel.many,
          });
    }
  }
  return { nodes, edges };
}
export const edgeKey = (a: Arc) => JSON.stringify([a.from, a.id, a.to]);
export function explore(
  graph: Graph,
  start: string,
  depth: number,
  relation: string,
  direction: "both" | "out" | "in",
  limit = 60,
) {
  const all = new Map(graph.nodes.map((n) => [n.id, n]));
  const adjacency = new Map<string, { id: string; edge: Arc }[]>();
  const push = (from: string, id: string, edge: Arc) => {
    const group = adjacency.get(from) ?? [];
    group.push({ id, edge });
    adjacency.set(from, group);
  };
  const edges = graph.edges.filter(
    (e) => (!relation || e.id === relation) && all.has(e.from) && all.has(e.to),
  );
  for (const e of edges) {
    if (direction !== "in") push(e.from, e.to, e);
    if (direction !== "out") push(e.to, e.from, e);
  }
  const nodes: Vertex[] = [];
  const levels = new Map<string, number>();
  const paths = new Map<string, Arc[]>();
  let more = false;
  const place = (id: string, path: Arc[]) => {
    if (levels.has(id) || !all.has(id)) return;
    if (nodes.length >= limit) {
      more = true;
      return;
    }
    nodes.push(all.get(id)!);
    levels.set(id, path.length);
    paths.set(id, path);
  };
  if (start) {
    place(start, []);
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i],
        path = paths.get(n.id)!;
      if (path.length >= depth) continue;
      for (const a of adjacency.get(n.id) ?? []) place(a.id, [...path, a.edge]);
    }
  } else {
    const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
    for (const n of graph.nodes) if (!relation || linked.has(n.id)) place(n.id, []);
  }
  const visible = edges.filter((e) => levels.has(e.from) && levels.has(e.to));
  const ordered = [...visible].sort(
    (a, b) =>
      Number(paths.get(b.from)?.at(-1) === b || paths.get(b.to)?.at(-1) === b) -
      Number(paths.get(a.from)?.at(-1) === a || paths.get(a.to)?.at(-1) === a),
  );
  return { nodes, edges: ordered.slice(0, 120), paths, levels, more: more || visible.length > 120 };
}
export type Point = { x: number; y: number };
export function layout(graph: ReturnType<typeof explore>, root: string) {
  const points = new Map<string, Point>();
  const links = new Map(graph.nodes.map((n) => [n.id, new Set<string>()]));
  for (const e of graph.edges) {
    links.get(e.from)?.add(e.to);
    links.get(e.to)?.add(e.from);
  }
  const seeds = [...graph.nodes].sort(
    (a, b) =>
      Number(b.id === root) - Number(a.id === root) ||
      links.get(b.id)!.size - links.get(a.id)!.size,
  );
  const seen = new Set<string>();
  let top = 0;
  for (const seed of seeds) {
    if (seen.has(seed.id)) continue;
    const columns: string[][] = [[seed.id]];
    seen.add(seed.id);
    for (const [i, col] of columns.entries())
      for (const id of col) {
        for (const next of links.get(id)!)
          if (!seen.has(next)) {
            seen.add(next);
            (columns[i + 1] ??= []).push(next);
          }
      }
    const height = Math.max(...columns.map((col) => col.length));
    columns.forEach((col, x) =>
      col.forEach((id, y) =>
        points.set(id, { x: x * 330, y: top + (y + (height - col.length) / 2) * 112 }),
      ),
    );
    top += (height + 0.35) * 112;
  }
  return points;
}
export type SavedView = {
  name: string;
  concept: string;
  columns: string[];
  metrics: string[];
  style: "cards" | "table";
};
export function cleanView(value: unknown, m: Model): SavedView | undefined {
  if (!value || typeof value !== "object") return;
  const raw = value as Partial<SavedView>;
  const c = m.concepts.find((c) => c.id === raw.concept && !c.abstract);
  if (
    !c ||
    typeof raw.name !== "string" ||
    !raw.name.trim() ||
    !Array.isArray(raw.columns) ||
    !Array.isArray(raw.metrics)
  )
    return;
  const props = propsOf(m, c);
  return {
    name: raw.name.trim().slice(0, 40),
    concept: c.id,
    columns: props.filter((p) => p.key || raw.columns?.includes(p.id)).map((p) => p.id),
    metrics: (m.measures ?? [])
      .filter((d) => d.concept === c.id && raw.metrics?.includes(d.id))
      .map((d) => d.id),
    style: raw.style === "cards" ? "cards" : "table",
  };
}
