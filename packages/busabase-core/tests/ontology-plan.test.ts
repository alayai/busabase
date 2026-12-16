import { expect, it } from "vitest";
import { baseConcept, baseProp, edge } from "../src/domains/ontology/discovery";
import type { Model } from "../src/domains/ontology/model";
import { directMetric, intentSchema, parseIntent } from "../src/domains/ontology/query";
import { compileReadPlan, readReceipt } from "../src/domains/ontology/read-plan";
const c = baseConcept("orders", "采购订单");
c.props = [
  baseProp("no", "订单号", "text", true),
  baseProp("qty", "金额", "number"),
  baseProp("region", "地区", "text"),
  baseProp("date", "下单日", "date"),
];
const m: Model = {
  concepts: [c, baseConcept("lines", "明细"), baseConcept("items", "物料")],
  relations: [
    edge("parent", "lines", "orders", "所属订单", "包含明细"),
    edge("item", "lines", "items", "引用物料", "被引用"),
  ],
  paths: [
    {
      id: "detail",
      label: "物料范围",
      first: "parent",
      reverseFirst: true,
      second: "item",
      reverseSecond: false,
    },
  ],
  measures: [
    {
      id: "total",
      label: "采购总额",
      aliases: "采购合计、订单合计",
      fn: "sum",
      concept: "orders",
      field: "qty",
      timeField: "date",
      unit: "元",
    },
  ],
};
const q = intentSchema.parse({});
it("compiles a complete alias question, month and grouping with visible parameters", () => {
  const parsed = parseIntent(m, [], "请问2026年5月按地区分组统计订单合计是多少？", q);
  expect(parsed).toMatchObject({ metric: "total", month: "2026-05", group: "region" });
  if ("status" in parsed) throw Error(parsed.message);
  const plan = compileReadPlan(m, [], parsed, "postgres");
  expect(plan.parameters).toEqual([
    { label: "统计月份", value: "2026-05" },
    { label: "分组", value: "采购订单 · 地区" },
  ]);
  expect(plan.steps[0].description).toContain("求和(金额)");
  expect(
    readReceipt(plan, {
      status: "answered",
      message: "ok",
      count: 350,
      records: [],
      truncated: true,
    }),
  ).toMatchObject({ matched: 350, returned: 0, truncated: true });
});
it("never uses the fast path for an unconsumed scope or evidence request", () => {
  for (const s of [
    "S01 采购总额",
    "南区采购总额",
    "采购合计及文档证据",
    "采购合计同比",
    "PO-1 按地区统计采购总额",
  ])
    expect(directMetric(m, s, q)).toBeUndefined();
  expect(directMetric(m, "采购总额", { ...q, root: "row" })).toBeUndefined();
});
it("rejects conflicting dimensions, ambiguous aliases and non-query actions", () => {
  for (const s of ["按未登记字段统计采购合计", "2026年13月采购合计"])
    expect(parseIntent(m, [], s, q)).toMatchObject({ status: "clarify" });
  expect(parseIntent(m, [], "按地区汇总采购总额", { ...q, group: "no" })).toMatchObject({
    status: "clarify",
  });
  expect(parseIntent(m, [], "更新订单合计", q)).toMatchObject({ status: "unanswerable" });
  const alt = structuredClone(m);
  alt.measures!.push({ ...alt.measures![0], id: "other", label: "第二指标" });
  expect(parseIntent(alt, [], "采购合计", q)).toMatchObject({ status: "clarify" });
});
it("shows direction and limits without physical database identifiers", () => {
  const p = compileReadPlan(
    m,
    [],
    { ...q, path: "detail", metric: "total", evidence: true },
    "model",
  );
  expect(p.steps[0].description).toContain("采购订单 → 包含明细（反向） → 明细");
  expect(p.steps.map((s) => s.operation)).toEqual(["relations", "aggregate", "evidence"]);
  expect(p.limits.citations).toBe(20);
});
