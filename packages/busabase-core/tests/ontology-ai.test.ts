import { describe, expect, it } from "vitest";
import { compileSuggestion, generationSchema } from "../src/domains/ontology/ai-model";
import { baseConcept, baseProp, edge, type Proposal } from "../src/domains/ontology/discovery";
import { validate } from "../src/domains/ontology/model";

function input() {
  return {
    entities: [
      { name: "客户", key: "客户编码", description: "签约主体", attributes: [] },
      {
        name: "合同",
        key: "合同编号",
        description: "协议",
        attributes: [{ name: "金额", required: true, type: "number" }],
      },
    ],
    relations: [{ from: "客户", name: "签订", to: "合同", inverse: "归属", many: true }],
    metrics: [{ owner: "合同", name: "合同金额", field: "金额", fn: "sum" }],
  };
}
function source(): Proposal {
  const a = baseConcept("customer", "客户"),
    b = baseConcept("contract", "合同");
  a.base = "customers";
  a.props = [baseProp("code", "客户编码", "text", true)];
  a.mapping = { code: "col1", rel: "col2" };
  b.props = [baseProp("num", "合同编号", "text", true), baseProp("amount", "金额", "number")];
  b.mapping = { num: "col3", amount: "col4" };
  b.base = "contracts";
  return {
    format: "catalog",
    model: { concepts: [a, b], relations: [edge("rel", "customer", "contract", "签订", "客户")] },
    profiles: [],
    links: [],
    loss: [],
  };
}
describe("AI model compiler", () => {
  it("uses stable IDs, key requirements, typed metrics and unresolved bindings for new models", () => {
    const a = compileSuggestion(input()),
      b = compileSuggestion(input());
    expect(a).toEqual(b);
    expect(validate(a.model)).toEqual([]);
    expect(a.model.concepts[0]).toMatchObject({
      base: "",
      mapping: {},
      strict: false,
      props: [{ key: true, required: true }],
    });
    const amount = a.model.concepts[1].props.find((p) => p.label === "金额");
    expect(amount).toMatchObject({ kind: "number", key: false, required: true });
    expect(a.model.measures?.[0]).toMatchObject({ field: amount?.id, fn: "sum" });
    expect(a.model.relations[0].to).toBe(a.model.concepts[1].id);
  });
  it("rejects generated physical bindings, raw commands and approval instructions", () => {
    for (const value of [
      { base: "untrusted" },
      { sql: "select 1" },
      { approved: true },
      { mapping: { code: "col1" } },
    ]) {
      const plan = input();
      Object.assign(plan.entities[0], value);
      expect(() => compileSuggestion(plan)).toThrow();
    }
  });
  it("pins existing keys, field IDs, types, strict mode and relationship cardinality", () => {
    const catalog = source();
    const plan = input();
    plan.entities[1].key = "金额";
    plan.entities[1].attributes[0].type = "text";
    const result = compileSuggestion(plan, catalog);
    const c = result.model.concepts[1];
    expect(c.props).toEqual(catalog.model.concepts[1].props);
    expect(c.mapping).toEqual({ num: "col3", amount: "col4" });
    expect(result.model.relations).toEqual(catalog.model.relations);
    expect(catalog.model.concepts[0].description).toBe("");
    expect(result.loss.length).toBeGreaterThan(0);
  });
  it("keeps the generation schema free of physical field IDs", () => {
    const schema = JSON.stringify(generationSchema(source().model));
    expect(schema).toContain("客户编码");
    expect(schema).not.toContain("col1");
    expect(schema).not.toContain("customers");
  });
  it("does not accept a metric outside its owner or an unknown relation endpoint", () => {
    const wrong = input();
    wrong.metrics[0].owner = "客户";
    expect(() => compileSuggestion(wrong, source())).toThrow("AI_SCOPE");
    const orphan = input();
    orphan.relations[0].to = "供应商";
    expect(() => compileSuggestion(orphan)).toThrow("AI_SCOPE");
  });
  it("excludes unsupported aggregation without converting the user's requested statistic", () => {
    const plan = input();
    plan.metrics[0].field = "合同编号";
    const result = compileSuggestion(plan);
    expect(result.model.measures ?? []).toEqual([]);
    expect(result.loss[0]).toContain("不是数值列");
  });
  it("rejects duplicate and out-of-scope entities", () => {
    const plan = input();
    plan.entities.push({ ...plan.entities[0] });
    expect(() => compileSuggestion(plan)).toThrow("AI_INVALID");
    plan.entities[2].name = "无关数据";
    expect(() => compileSuggestion(plan, source())).toThrow("AI_SCOPE");
  });
  it("requires manual mapping for new links on existing tables", () => {
    const catalog = source();
    catalog.model.relations = [];
    delete catalog.model.concepts[0].mapping.rel;
    const result = compileSuggestion(input(), catalog);
    expect(result.model.concepts[0].mapping[result.model.relations[0].id]).toBeUndefined();
    expect(result.loss.join("")).toContain("未绑定实际关系列");
  });
});
