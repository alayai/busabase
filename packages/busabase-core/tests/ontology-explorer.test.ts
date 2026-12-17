import { expect, it } from "vitest";
import {
  cleanView,
  explore,
  layout,
  rowGraph,
  schemaGraph,
} from "../src/domains/ontology/explorer";
import { modelSchema } from "../src/domains/ontology/model";
const m = modelSchema.parse({
  concepts: ["job", "part", "vendor"].map((id) => ({
    id,
    label: id,
    props: [
      { id: id + "id", label: "编号", kind: "text", required: true, key: true },
      { id: id + "name", label: "名称", kind: "text", required: false, key: false },
    ],
  })),
  relations: [
    { id: "item", label: "物料", inverse: "使用工单", from: "job", to: "part", min: 0, many: true },
    {
      id: "supplied",
      label: "供货方",
      inverse: "供应",
      from: "part",
      to: "vendor",
      min: 0,
      many: false,
    },
  ],
});
const rows = [
  {
    id: "a",
    concept: "job",
    head: "x",
    values: { jobid: "A", item: ["b", "b", "c", "hidden"], secret: "内部数据" },
  },
  { id: "b", concept: "part", head: "y", values: { partid: "B", supplied: "c" } },
  { id: "c", concept: "vendor", head: "z", values: { vendorid: "C" } },
];
it("keeps only authorized endpoints and visible search fields, even with duplicate and mismatched links", () => {
  const g = rowGraph(m, rows);
  expect(g.edges).toHaveLength(2);
  expect(g.nodes[0].search).not.toContain("内部数据");
  expect(
    rowGraph(
      m,
      rows.filter((r) => r.id !== "b"),
    ).edges,
  ).toHaveLength(0);
  expect(explore(g, "missing", 1, "", "both").nodes).toEqual([]);
});
it("finds a directional path and applies depth and relation filters", () => {
  const g = rowGraph(m, rows);
  expect(
    explore(g, "c", 2, "", "in")
      .paths.get("a")
      ?.map((e) => e.id),
  ).toEqual(["supplied", "item"]);
  expect(explore(g, "a", 2, "", "in").nodes).toHaveLength(1);
  expect(explore(g, "a", 1, "", "out").nodes).toHaveLength(2);
  expect(explore(g, "a", 3, "item", "both").nodes).toHaveLength(2);
});
it("bounds a dense cyclic graph and retains visible shortest paths", () => {
  const nodes = Array.from({ length: 200 }, (_, i) => ({
    id: String(i),
    label: String(i),
    count: 0,
    kind: "",
    search: "",
  }));
  const edges = nodes.flatMap((n) =>
    nodes.slice(0, 80).map((t) => ({ ...m.relations[0], from: n.id, to: t.id })),
  );
  const v = explore({ nodes, edges }, "0", 3, "", "both");
  expect(v.more).toBe(true);
  expect(v.nodes).toHaveLength(60);
  expect(v.edges).toHaveLength(120);
  for (const path of v.paths.values()) for (const e of path) expect(v.edges).toContain(e);
  expect(new Set([...layout(v, "0").values()].map((p) => p.x + "-" + p.y)).size).toBe(60);
});
it("keeps removed endpoints and indicates owner changes by id", () => {
  const next = structuredClone(m);
  next.concepts.pop();
  next.relations.pop();
  next.concepts[0].props.pop();
  const g = schemaGraph(next, m);
  expect(g.nodes.map((n) => n.change)).toEqual(["修改", "修改", "删除"]);
  expect(g.edges.at(-1)?.change).toBe("删除");
});
it("migrates a layout without persisting row values or obsolete fields", () => {
  const v = {
    name: " 采购 ",
    concept: "job",
    columns: ["jobname", "missing"],
    metrics: ["unknown"],
    search: "private",
    style: "cards",
  };
  expect(cleanView(v, m)).toEqual({
    name: "采购",
    concept: "job",
    columns: ["jobid", "jobname"],
    metrics: [],
    style: "cards",
  });
  expect(cleanView({ ...v, concept: "hidden" }, m)).toBeUndefined();
  expect(cleanView({ ...v, metrics: null }, m)).toBeUndefined();
});
