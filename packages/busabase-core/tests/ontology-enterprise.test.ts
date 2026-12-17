import { it, expect } from "vitest";
import { groundProposal } from "../src/domains/ontology/ai-grounding";
import { baseConcept, baseProp, edge, type Proposal } from "../src/domains/ontology/discovery";
import { type Model, type Row } from "../src/domains/ontology/model";
import { executeIntent, intentSchema, parseIntent } from "../src/domains/ontology/query";
import { followUp } from "../src/domains/ontology/follow-up";
import {
  assess,
  evaluateQuality,
  qualityKeys,
  reuseCorrections,
} from "../src/domains/ontology/quality";
import { compileReadPlan } from "../src/domains/ontology/read-plan";
const order = baseConcept("order", "采购明细");
it("isolates a selected ranking bucket after matching any filter", () => {
  const analysis = {
    ...q.analysis!,
    from: "2025-01",
    to: "2025-01",
    logic: "any" as const,
    pinGroup: true,
  };
  const filters = [
    { field: "vendor", value: "A" },
    { field: "no", value: "O2" },
    { field: "vendor", value: "B" },
  ];
  const drill = executeIntent(m, rows, { ...q, analysis, filters });
  expect(drill.answer.analysis?.series[0].total).toBe(100);
  expect(drill.answer.records?.map((r) => r.id)).toEqual(["O2"]);
  expect(executeIntent(m, rows, { ...q, analysis, filters, group: "no" }).answer.status).toBe(
    "clarify",
  );
});
it("grounds a ratio in the original case and blocks a reversed relationship", () => {
  const model = structuredClone(m);
  const vendor = baseConcept("partner", "供方");
  vendor.props = [baseProp("id", "供方编号", "text", true)];
  model.concepts.push(vendor);
  model.relations.push(edge("r", "order", "partner", "关联", "关联明细"));
  const report: Proposal = {
    model,
    profiles: [],
    links: [],
    loss: [],
    format: "AI",
    ai: { provider: "Ollama", model: "local", inputHash: "a", outputHash: "b" },
  };
  const text = "指标甲方占比定义为采购明细供应商等于A的占比。供方关联多个采购明细。";
  groundProposal(report, [
    {
      text,
      evidence: {
        source: "a",
        document: "b",
        chunk: "c",
        start: 0,
        end: text.length,
        revision: "1",
        digest: "d",
        truncated: false,
      },
    },
  ]);
  expect(report.model.measures?.find((d) => d.label === "甲方占比")?.numerator).toEqual({
    field: "vendor",
    op: "eq",
    value: "A",
  });
  expect(report.ai?.basis?.find((b) => b.id === "r")?.conflict).toContain("方向");
});
order.props = [
  baseProp("no", "订单号", "text", true),
  baseProp("day", "日期", "date"),
  baseProp("amount", "金额", "number"),
  baseProp("vendor", "供应商", "text"),
];
const m: Model = {
  concepts: [order],
  relations: [],
  measures: ["sum", "avg"].map((fn, i) => ({
    id: fn,
    label: i ? "平均金额" : "采购总额",
    concept: "order",
    field: "amount",
    unit: "元",
    timeField: "day",
    fn: fn as "sum" | "avg",
  })),
};
const rows: Row[] = [
  ["2024-01", 0, "A"],
  ["2024-12", 100, "A"],
  ["2025-01", 100, "B"],
  ["2025-01", 50, "A"],
  ["2025-03", 300, "B"],
].map(([date, amount, vendor], i) => ({
  id: "O" + i,
  head: "h",
  concept: "order",
  values: { no: "O" + i, day: date + "-01", amount, vendor },
}));
const q = intentSchema.parse({
  metric: "sum",
  analysis: { metrics: ["sum", "avg"], from: "2025-01", to: "2025-03" },
  group: "vendor",
});
it("retains empty months, zero baselines and weighted means", () => {
  const r = executeIntent(m, rows, q);
  const [sum, avg] = r.answer.analysis!.series;
  expect(sum.points.map((p) => p.value)).toEqual([150, null, 300]);
  expect(sum.points[0]).toMatchObject({ yoy: null, yearAgo: 0, mom: 0.5, previous: 100 });
  expect(sum.points[2].mom).toBeNull();
  expect(sum.total).toBe(450);
  expect(avg.total).toBe(150);
  expect(sum.ranking[0]).toMatchObject({ key: "B", value: 300 });
  expect([...r.scope]).toEqual(["O2", "O3", "O4"]);
});
it("recognizes a complete Chinese time range and rejects mixed units and unknown measures", () => {
  const x = parseIntent(
    m,
    rows,
    "2025年1月至2025年3月按供应商统计采购总额和平均金额趋势",
    intentSchema.parse({}),
  );
  expect(x).toMatchObject({
    metric: "sum",
    analysis: { metrics: ["sum", "avg"] },
    group: "vendor",
  });
  const mixed = structuredClone(m);
  mixed.measures![0].currencyField = "vendor";
  expect(executeIntent(mixed, rows, q).answer.status).toBe("clarify");
  expect(
    executeIntent(m, rows, { ...q, analysis: { ...q.analysis!, metrics: ["bogus"] } }).answer
      .status,
  ).toBe("clarify");
});
it("keeps OR filters through follow-up and changes interval without mutating prior plans", () => {
  const base = {
    ...q,
    analysis: { ...q.analysis!, logic: "any" as const },
    filters: [
      { field: "vendor", value: "A" },
      { field: "no", value: "O4" },
    ],
  };
  expect(executeIntent(m, rows, base).answer.analysis?.series[0].total).toBe(350);
  const next = followUp(m, base, "那3月呢");
  expect(next).toMatchObject({ analysis: { from: "2025-03", to: "2025-03", logic: "any" } });
  expect(q.analysis?.from).toBe("2025-01");
});
it("traverses three directed hops with reverse links and rejects discontinuities", () => {
  const graph: Model = {
    concepts: ["a", "b", "c", "d"].map((k) => baseConcept(k, k)),
    relations: [
      edge("ab", "a", "b", "1", "2"),
      edge("cb", "c", "b", "3", "4"),
      edge("cd", "c", "d", "5", "6"),
    ],
  };
  const r: Row[] = graph.concepts.map((c) => ({
    concept: c.id,
    id: c.id,
    head: "h",
    values: c.id === "a" ? { ab: ["b", "b"] } : c.id === "c" ? { cb: "b", cd: "d" } : {},
  }));
  const plan = intentSchema.parse({
    root: "a",
    hops: [
      { relation: "ab", reverse: false },
      { relation: "cb", reverse: true },
      { relation: "cd", reverse: false },
    ],
  });
  expect(executeIntent(graph, r, plan).answer.records?.map((x) => x.id)).toEqual(["d"]);
  expect(compileReadPlan(graph, r, plan, "model").graph?.depth).toBe(3);
  plan.hops![1].reverse = false;
  expect(executeIntent(graph, r, plan).answer.status).toBe("clarify");
  expect(intentSchema.safeParse({ ...plan, hops: [...plan.hops!, ...plan.hops!] }).success).toBe(
    false,
  );
});
it("scores evidence, flags aliases and preserves reviewed descriptions without changing keys", () => {
  const report: Proposal = {
    model: structuredClone(m),
    profiles: [],
    links: [],
    format: "AI",
    loss: [],
    ai: {
      provider: "Ollama",
      model: "m",
      inputHash: "a",
      outputHash: "b",
      basis: [{ id: "order", label: "采购明细", column: "table", matches: [], conflict: "冲突" }],
      applied: { actor: "a", paths: ["order/*"], revision: 2 },
    },
  };
  const draft = structuredClone(m);
  draft.concepts[0].description = "逐行核实";
  draft.concepts.push({ ...baseConcept("another", "采购行"), aliases: "采购明细" });
  assess(report, draft);
  expect(report.ai?.basis?.[0].confidence?.score).toBeLessThanOrEqual(25);
  expect(report.ai?.basis?.[0].related).toContain("采购行");
  reuseCorrections(report, structuredClone(report), draft);
  expect(report.model.concepts[0].description).toBe("逐行核实");
  expect(report.model.concepts[0].props).toEqual(order.props);
  const keys = qualityKeys(m);
  expect(evaluateQuality(["a", "b", "b"], ["a", "c"], 4, 3)).toMatchObject({
    precision: 0.5,
    recall: 0.5,
    adoption: 0.75,
  });
  expect(evaluateQuality(keys, keys, 0, 0)).toMatchObject({
    precision: 1,
    recall: 1,
    adoption: null,
  });
});
