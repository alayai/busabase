import { expect, it } from "vitest";
import { baseConcept, baseProp, edge, type Proposal } from "../src/domains/ontology/discovery";
import { groundProposal, incompleteIdentity } from "../src/domains/ontology/ai-grounding";
import { requiredReviews } from "../src/domains/ontology/ai-evidence";

function sample(texts: string[], fixed = true) {
  const a = baseConcept("order", "采购明细"),
    b = baseConcept("material", "物料");
  a.props = [
    baseProp("line", "行号", "text", fixed),
    baseProp("no", "订单号", "text", true),
    baseProp("amount", "金额", "number"),
  ];
  b.props = [baseProp("code", "编码", "text", true)];
  const catalog = { concepts: [a, b], relations: [] };
  const r: Proposal = {
    model: {
      concepts: structuredClone(catalog.concepts),
      relations: [edge("uses", "order", "material", "涉及", "相关明细")],
    },
    format: "AI",
    profiles: [],
    links: [],
    loss: [],
    sourceMap: {
      order: "db.line",
      line: "db.line.index",
      no: "db.line.no",
      amount: "db.line.price",
      material: "db.product",
    },
    ai: { provider: "Ollama", model: "local", inputHash: "i", outputHash: "o" },
  };
  const windows = texts.map((text, i) => ({
    text,
    evidence: {
      source: "wk",
      document: "doc" + i,
      chunk: "c",
      start: 6,
      end: 6 + text.length,
      truncated: false,
      digest: "h",
      revision: "1",
    },
  }));
  r.ai!.documents = windows.map((w) => w.evidence);
  groundProposal(r, windows, fixed ? catalog : undefined);
  return {
    r,
    basis: (id: string) => r.ai!.basis!.find((b) => b.id === id)!,
    order: r.model.concepts[0],
  };
}
it("links declared keys, constraints, endpoints and aggregate columns to exact excerpts", () => {
  const text =
    "📦。采购明细以行号和订单号作为复合业务键。采购明细金额必填。采购明细必须涉及多个物料。指标采购总额定义为采购明细金额的合计。";
  const { r, order, basis } = sample([text]);
  expect(order.props[2].required).toBe(true);
  expect(basis("order").dependencies?.map((d) => d.column)).toEqual([
    "db.line.index",
    "db.line.no",
  ]);
  expect(basis("line").rules?.[0].match.start).toBe(9);
  expect(basis("uses").dependencies?.map((d) => d.column)).toEqual(["db.line", "db.product"]);
  expect(r.model.relations[0]).toMatchObject({ min: 1, many: true });
  const metric = r.model.measures![0];
  expect(metric).toMatchObject({ label: "采购总额", fn: "sum", field: "amount" });
  expect(basis(metric.id).dependencies?.[1].column).toBe("db.line.price");
  const range = basis(metric.id).rules![0].match;
  expect(text.slice(range.start - 6, range.end - 6)).toBe("指标采购总额定义为采购明细金额的合计。");
  expect(JSON.stringify(r.ai)).not.toContain("📦");
});
it("preserves catalog keys on conflict and requires review on the field as well as the owner", () => {
  const { order, r } = sample(["采购明细按订单号唯一标识。"]);
  expect(order.props.filter((p) => p.key)).toHaveLength(2);
  expect(requiredReviews(r.ai!, ["order/*", "line/*", "amount/*"])).toEqual(["order", "line"]);
});
it("detects incomplete or reversed identities without relying on checkbox order", () => {
  const { r, order } = sample(["采购明细按订单号和行号作为复合业务键。"], false);
  expect(order.props.map((p) => p.id)).toEqual(["no", "line", "amount"]);
  const draft = structuredClone(r.model);
  expect(incompleteIdentity(r.model, draft, ["line/*", "no/*"])).toBeUndefined();
  draft.concepts[0].props.reverse();
  expect(incompleteIdentity(r.model, draft, ["line/*", "no/*"])).toBe("采购明细");
  draft.concepts[0].props.pop();
  expect(incompleteIdentity(r.model, draft, ["line/*"])).toBe("采购明细");
});
it("keeps both sources for contested constraints and no automatic metric on conflicting formulas", () => {
  const { r, basis, order } = sample([
    "采购明细金额必填。指标采购总额为采购明细金额的总和。采购明细可以涉及多个物料。",
    "采购明细金额选填。指标采购总额为采购明细金额的平均值。采购明细只能涉及一个物料。",
  ]);
  expect(requiredReviews(r.ai!, ["amount/*", "uses/*"])).toEqual(["amount", "uses"]);
  expect(basis("uses").rules?.map((r) => r.match.index)).toEqual([0, 1]);
  expect(order.props[2].required).toBe(false);
  expect(r.model.measures?.length ?? 0).toBe(0);
});
it("rejects uncertain and incompatible formulas or unknown key components", () => {
  const { r, order } = sample([
    "采购明细按租户和订单号作为复合键。指标总计为采购明细订单号的合计。假设指标总计为采购明细金额的合计。采购明细金额是否必填？",
  ]);
  expect(r.model.measures?.length ?? 0).toBe(0);
  expect(order.props[2].required).toBe(false);
});
