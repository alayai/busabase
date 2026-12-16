import { describe, it, expect } from "vitest";
import {
  applySemantic,
  semanticInput,
  changesSinceApproval,
  duplicateHints,
} from "../src/domains/ontology/ai-analysis";
import { buildBasis, requiredReviews } from "../src/domains/ontology/ai-evidence";
import { compileSuggestion, constrainRequest } from "../src/domains/ontology/ai-model";
import { supportsMetric } from "../src/domains/ontology/metrics-sql";
import { intentSchema } from "../src/domains/ontology/query";
import { checkRows } from "../src/domains/ontology/model";
const goal =
  "建立设备和工单两个对象。设备又称机器，设备用厂区和设备编号作为复合业务键。工单必须报修一个设备。";
const sample = () => ({
  entities: [
    {
      name: "设备",
      key: "设备编号",
      attributes: [{ name: "厂区", type: "text", required: false }],
      description: "机器",
    },
    { name: "工单", key: "工单号", attributes: [], description: "维修" },
  ],
  relations: [{ name: "报修", from: "工单", to: "设备", many: false, inverse: "维修记录" }],
  metrics: [{ name: "工单总数", owner: "工单", field: "工单号", fn: "count" }],
});
const docs = ["每台机器必须填写产地。", "资产可不登记制造地点。"].map((text, index) => ({
  text,
  evidence: {
    index,
    source: "test",
    document: "doc" + index,
    chunk: "c",
    revision: "1",
    digest: "h",
    start: 3,
    end: 3 + text.length,
    truncated: false,
  },
}));
function prepared() {
  const report = compileSuggestion(sample());
  report.ai = {
    provider: "Ollama",
    model: "local",
    inputHash: "i",
    outputHash: "o",
    basis: buildBasis(report, docs),
  };
  return report;
}
describe("M9 and M10 release regressions", () => {
  it("supports compound names and excludes invented types only for explicitly closed domains", () => {
    const source = sample();
    source.entities.push({ name: "厂区", key: "厂区", attributes: [], description: "地域" });
    const limited = constrainRequest(source, goal);
    expect(limited.raw.entities.map((x) => x.name)).toEqual(["设备", "工单"]);
    expect(limited.warnings.length).toBe(1);
    expect(constrainRequest(source, "研究设备").raw.entities.length).toBe(3);
    const report = prepared();
    const { lines } = semanticInput(report, goal, docs);
    applySemantic(report, { identities: [], links: [], citations: [] }, lines, goal, false);
    const [device] = report.model.concepts;
    expect(device.aliases).toBe("机器");
    expect(device.props.filter((p) => p.key && p.required).map((p) => p.label)).toEqual([
      "厂区",
      "设备编号",
    ]);
    expect(report.model.relations[0]).toMatchObject({ to: device.id, many: false, min: 1 });
    const draft = structuredClone(report.model);
    draft.concepts[0].id = "old";
    draft.concepts[0].label = "机器";
    expect(duplicateHints(report.model, draft).join("")).toContain("重复对象");
  });
  it("marks a reversed direction and only references verified sentences", () => {
    const report = prepared();
    const { lines } = semanticInput(report, goal, docs);
    applySemantic(
      report,
      {
        identities: [],
        links: [{ from: "设备", to: "工单", name: "报修", cardinality: "many", required: false }],
        citations: [
          { item: "T1", sentence: "L0", stance: "mention", contradicts: "L1" },
          { item: "T1", sentence: "L9", stance: "deny", contradicts: "" },
        ],
      },
      lines,
      goal,
      false,
    );
    const ai = report.ai;
    const field = ai?.basis?.[1];
    expect(field?.matches.length).toBe(2);
    expect(field?.matches.every((r) => r.semantic && r.start === 3)).toBe(true);
    expect(report.model.relations[0].from).toBe(report.model.concepts[1].id);
    if (!ai || !field) throw Error("missing evidence");
    expect(
      requiredReviews(ai, [field.id + "/*", report.model.relations[0].id + "/*"]),
    ).toHaveLength(2);
  });
  it("keeps explicitly requested attributes and drops extra fields and redundant inverse links", () => {
    const raw = sample();
    raw.entities[0].attributes.push({ name: "推测数量", type: "number", required: false });
    raw.relations.push({ from: "设备", to: "工单", name: "维修记录", inverse: "报修", many: true });
    const { raw: output, warnings } = constrainRequest(
      raw,
      goal + "关系名为报修，反向名为维修记录。无需额外属性。",
    );
    expect(output.entities[0].attributes.map((p) => p.name)).toEqual(["厂区"]);
    expect(output.relations).toHaveLength(1);
    expect(warnings.join("")).toContain("推测数量");
  });
  it("does not let semantic suggestions overwrite catalog bindings", () => {
    const report = prepared(),
      before = structuredClone(report.model);
    applySemantic(
      report,
      {
        identities: [{ entity: "设备", keys: ["厂区", "设备编号"], aliases: ["猜测"] }],
        links: [{ name: "报修", from: "工单", to: "设备", cardinality: "many", required: true }],
        citations: [],
      },
      [],
      goal,
      true,
    );
    expect(report.model.concepts[0].aliases).toBe("机器");
    expect(report.model.concepts[0].props).toEqual(before.concepts[0].props);
    expect(report.model.relations).toEqual(before.relations);
    expect(report.model.concepts[0].mapping).toEqual(before.concepts[0].mapping);
  });
  it("records only accepted field changes, never unrelated values", () => {
    const report = prepared(),
      draft = structuredClone(report.model);
    const c = draft.concepts[0];
    if (!report.ai) throw Error("missing suggestion");
    report.ai.applied = { revision: 2, actor: "reviewer", paths: [c.id + "/description"] };
    c.description = "新描述";
    c.label = "改名";
    c.base = "private";
    expect(changesSinceApproval(report, draft)).toEqual([
      { label: "设备", field: "description", proposed: "机器", current: "新描述" },
    ]);
  });
  it("selects SQL only for same grain queries and keeps endpoints in delta checks", () => {
    const m = prepared().model,
      metric = m.measures?.[0].id;
    expect(supportsMetric(m, intentSchema.parse({ metric }))).toBe(true);
    expect(
      supportsMetric(m, intentSchema.parse({ metric, group: m.concepts[0].props[0].id })),
    ).toBe(false);
    expect(supportsMetric(m, intentSchema.parse({ metric, evidence: true }))).toBe(false);
    const r = m.relations[0],
      row = {
        id: "work",
        head: "1",
        concept: r.from,
        values: { [r.id]: "machine", [m.concepts[1].props[0].id]: "W1" },
      };
    expect(checkRows(m, [row], new Set(["work"])).some((i) => i.code === "ORPHAN")).toBe(true);
    expect(
      checkRows(
        m,
        [row, { id: "machine", head: "1", concept: r.to, values: {} }],
        new Set(["work"]),
      ),
    ).toHaveLength(0);
  });
});
