import { describe, expect, it } from "vitest";
import {
  canonical,
  changes,
  checkRows,
  measure,
  modelSchema,
  semantics,
  traverse,
  validate,
} from "../src/domains/ontology/model";

function model() {
  return modelSchema.parse({
    concepts: ["device", "job"].map((id) => ({
      id,
      label: id,
      props: [{ id: id + "id", label: "编码", kind: "text", required: true, key: true }],
    })),
    relations: [
      { id: "ref", label: "设备", from: "job", to: "device", inverse: "工单", min: 1, many: false },
    ],
  });
}
const a = { id: "a", head: "abc", concept: "device", values: { deviceid: "A-1" } };
const b = { id: "b", head: "def", concept: "job", values: { jobid: "W1", ref: "a" } };
describe("business ontology", () => {
  it("canonicalizes key order and ignores layout metadata", () => {
    expect(canonical({ a: 1, b: 2 })).toBe(canonical({ b: 2, a: 1 }));
    expect(modelSchema.parse({ ...model(), layout: 1 })).toEqual(model());
  });
  it("requires real primary keys and checks endpoints", () => {
    const m = model();
    m.concepts[0].props = [];
    m.relations[0].to = "missing";
    expect(validate(m).map((x) => x.code)).toEqual(["MISSING_KEY", "ENDPOINT"]);
  });
  it("rejects bad defaults and inheritance cycles", () => {
    const m = model();
    const c = m.concepts[0];
    c.parent = c.id;
    c.abstract = true;
    c.props[0].kind = "number";
    c.props[0].initial = "x";
    expect(validate(m).map((x) => x.code)).toEqual(
      expect.arrayContaining(["INVALID_PARENT", "DEFAULT"]),
    );
  });
  it("detects duplicates, orphans and blank keys", () => {
    const errors = checkRows(model(), [
      a,
      { ...a, id: "a2", values: { deviceid: "a-1" } },
      { ...b, values: { jobid: "", ref: "gone" } },
    ]);
    expect(errors.map((x) => x.code)).toEqual(["DUPLICATE_KEY", "VALUE", "ORPHAN"]);
  });
  it("checks composite keys and cardinality", () => {
    const m = model();
    const c = m.concepts[0];
    c.props.push({ ...c.props[0], id: "plant", label: "厂区" });
    const rows = [
      { ...a, values: { ...a.values, plant: "A" } },
      { ...a, id: "a2", values: { ...a.values, plant: "B" } },
      b,
    ];
    expect(checkRows(m, rows)).toHaveLength(0);
    m.relations[0].oneToOne = true;
    expect(
      checkRows(m, [...rows, { ...b, id: "b2", values: { ...b.values, jobid: "W2" } }])[0].code,
    ).toBe("CARDINALITY");
  });
  it("traverses forward and reverse without leaking missing endpoints", () => {
    expect(traverse(model(), [a, b], "a", 3).steps).toEqual([
      { id: "b", level: 1, via: "工单", from: "a" },
    ]);
    expect(traverse(model(), [a, b], "b").steps[0].via).toBe("设备");
    expect(traverse(model(), [b], "b").steps).toHaveLength(0);
  });
  it("bounds a cyclic graph", () => {
    const m = model();
    m.relations[0].from = "job";
    m.relations[0].to = "job";
    const rows = Array.from({ length: 230 }, (_, i) => ({
      ...b,
      id: String(i),
      values: { ref: "0" },
    }));
    const result = traverse(m, rows, "0", 3);
    expect(result.truncated).toBe(true);
    expect(result.steps).toHaveLength(199);
  });
  it("keeps stable semantics when repositioned and requires review for unit changes", () => {
    const a = model(),
      b = model();
    b.concepts.reverse();
    expect(semantics(a)).toEqual(semantics(b));
    b.concepts[1].props[0].unit = "kWh";
    expect(semantics(a)).not.toEqual(semantics(b));
    expect(changes(a, b)[0].impact).toBe("破坏");
  });
  it("validates measure dependencies, own-grain sums and omissions", () => {
    const m = model();
    const amount = {
      ...m.concepts[1].props[0],
      key: false,
      kind: "number" as const,
      id: "price",
      label: "金额",
    };
    m.concepts[1].props.push(amount);
    const metric = {
      id: "revenue",
      concept: "job",
      field: "price",
      label: "总额",
      unit: "元",
      fn: "sum" as const,
    };
    m.measures = [metric];
    expect(validate(m)).toHaveLength(0);
    expect(
      measure(metric, [
        a,
        { ...b, values: { price: 1000 } },
        { ...b, id: "x", values: { price: 500 } },
      ]),
    ).toBe(1500);
    expect(measure(metric, [])).toBeNull();
    const old = structuredClone(m);
    m.concepts[1].props.pop();
    expect(validate(m)[0].code).toBe("METRIC_DEPENDENCY");
    expect(changes(old, m)[0].affected).toContain("总额");
  });
  it("binds immutable asset references to the reviewed snapshot independently of display order", () => {
    const before = model();
    const a = { id: "asset1", name: "第一份", sha: "a".repeat(64) };
    const b = { id: "asset2", name: "第二份", sha: "b".repeat(64) };
    expect(semantics({ ...before, attachments: [] })).toEqual(semantics(before));
    expect(semantics({ ...before, attachments: [a, b] })).toEqual(
      semantics({ ...before, attachments: [b, a] }),
    );
    expect(semantics({ ...before, attachments: [a] })).not.toEqual(
      semantics({ ...before, attachments: [b] }),
    );
    expect(changes({ ...before, attachments: [a] }, before)[0].impact).toEqual("破坏");
    expect(
      validate({ ...before, attachments: [a, a] }).some((i) => i.code === "ASSET_DUPLICATE"),
    ).toBe(true);
  });
  it("reports the actual cycle in an invalid hierarchy", () => {
    const m = model();
    m.concepts[0].parent = "job";
    m.concepts[1].parent = "device";
    expect(validate(m).find((i) => i.code === "INVALID_PARENT")?.message).toContain(
      "device → job → device",
    );
  });
  it("classifies edits and removal", () => {
    const m = model();
    m.concepts[0].label = "工装";
    m.relations = [];
    expect(changes(model(), m).map((x) => x.impact)).toEqual(["兼容", "破坏"]);
  });
});
