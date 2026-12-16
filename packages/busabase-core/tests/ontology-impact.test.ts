import { it, expect } from "vitest";
import {
  baseConcept,
  baseProp,
  edge,
  hashId,
  type Proposal,
} from "../src/domains/ontology/discovery";
import { impactPlan, type ImpactSource } from "../src/domains/ontology/wk-impact";
import { canonical, type Model } from "../src/domains/ontology/model";

const change = {
  document: "doc",
  chunk: "chunk",
  index: 0,
  revision: 2,
  state: "updated" as const,
};
const ref = {
  source: "wk",
  document: "doc",
  chunk: "chunk",
  revision: "1",
  start: 51,
  end: 80,
  truncated: true,
  digest: "old",
};
function setup() {
  const c = baseConcept("order", "采购单"),
    b = baseConcept("supplier", "供应商");
  c.props = [
    baseProp("code", "编号", "text", true),
    { ...baseProp("amount", "金额", "number"), unit: "元" },
  ];
  const model: Model = {
    concepts: [c, b],
    relations: [edge("link", "order", "supplier", "关联", "提供")],
    measures: [
      {
        id: "total",
        label: "大额采购",
        concept: "order",
        field: "amount",
        fn: "sum",
        unit: "元",
        filters: [{ field: "amount", op: "gt", value: "100000" }],
      },
    ],
  };
  const ids = ["order", "code", "amount", "link", "total"];
  const report: Proposal = {
    model,
    format: "AI",
    loss: [],
    profiles: [],
    links: [],
    ai: {
      provider: "Ollama",
      model: "local",
      inputHash: "i",
      outputHash: "o",
      documents: [ref, { ...ref, document: "other" }],
      applied: { actor: "a", paths: ids.map((x) => x + "/*"), revision: 2 },
      basis: ids.map((id) => ({
        id,
        label: id,
        matches: [{ index: 0, start: 51, end: 80, polarity: "positive" }],
      })),
    },
  };
  const origin: ImpactSource = { report, locks: [], ignored: [] };
  const draft = structuredClone(model);
  const plan = (text?: string) =>
    impactPlan(
      draft,
      origin,
      change,
      "wk",
      text
        ? { text, evidence: { ...ref, digest: "new", revision: "2", end: ref.start + text.length } }
        : undefined,
    );
  return { draft, origin, plan };
}
it("matches the exact evidence range and mutates only the selected field", () => {
  const { draft, plan } = setup();
  const text = "📄。采购单金额必填。采购单必须关联多个供应商。";
  const preview = plan(text);
  expect([...preview.changes.keys()]).toEqual(["amount/required", "link/many", "link/min"]);
  expect(preview.rows[0].proof).toEqual({ start: 54, end: 62 });
  preview.changes.get("link/many")!();
  expect(preview.model.relations[0]).toMatchObject({ many: true, min: 0 });
  expect(draft.relations[0].many).toBe(false);
  expect(preview.model.concepts).toEqual(draft.concepts);
});
it.each([
  ["20万", "200000"],
  ["0.0025亿", "250000"],
  ["5.12", "5.12"],
])("normalizes %s元", (amount, expected) => {
  const result = setup().plan("大额采购仅统计金额超过" + amount + "元。");
  result.changes.get("total/filters")!();
  expect(result.model.measures?.[0].filters?.[0].value).toBe(expected);
});
it("does not convert workflow examples, ambiguous, unsupported or contradictory statements into model changes", () => {
  const { plan } = setup();
  for (const text of [
    "金额超过20万元由经理审批。",
    "大额采购仅统计金额超过999999999999亿元。",
    "大额采购仅统计金额超过20吨。",
    "采购单编号选填。",
    "采购单金额必填。采购单金额可选。",
    "采购单又称供应商。",
    "采购单金额是否必填？",
    "假设采购单金额必填。",
    "采购单不再关联多个供应商。",
    "大额采购统计金额小于20万元。",
  ])
    expect(plan(text).changes.size, text).toBe(0);
});
it("keeps ignored, locked and manually edited fields read-only", () => {
  const { origin, plan, draft } = setup();
  origin.locks = ["link/*"];
  origin.ignored = [hashId("amount/required", canonical(true))];
  draft.concepts[0].props[1].unit = "美元";
  const r = plan("采购单金额必填。采购单金额单位为万元。采购单可以关联多个供应商。");
  expect(r.rows.slice(0, 3).map((x) => x.state)).toEqual(["ignored", "manual", "locked"]);
  expect(r.changes.size).toBe(0);
});
it("does not reuse another document's match or an unaccepted field", () => {
  const { origin, plan } = setup();
  const ai = origin.report.ai!;
  ai.basis!.find((x) => x.id === "link")!.matches[0].index = 1;
  ai.applied!.paths = ["link/*", "amount/unit"];
  expect(plan("采购单可以关联多个供应商。采购单金额必填。").changes.size).toBe(0);
});
it("reports missing model items and disabled or removed sources without deletion", () => {
  const { draft, plan } = setup();
  draft.relations = [];
  const { rows, changes } = plan();
  expect(rows.find((x) => x.id === "link")?.state).toBe("missing");
  expect(rows.find((x) => x.id === "amount")?.state).toBe("unavailable");
  expect(changes.size).toBe(0);
});
