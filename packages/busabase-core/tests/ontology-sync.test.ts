import { describe, expect, it } from "vitest";
import { baseConcept, baseProp, edge } from "../src/domains/ontology/discovery";
import { mappingSuggestions } from "../src/domains/ontology/mapping-suggestions";
import type { Source } from "../src/domains/ontology/model";
import { compareBlocks } from "../src/domains/ontology/wk-delta";

function sample() {
  const a = baseConcept("mat", "物料"),
    b = baseConcept("issue", "质量问题");
  a.aliases = "零件";
  a.props = [baseProp("part", "编码", "text", true)];
  b.props = [baseProp("number", "编号", "text", true)];
  const rel = edge("link", "mat", "issue", "涉及", "影响");
  const table = (id: string, name: string, column: string): Source => ({
    id,
    name,
    slug: id,
    nodeId: id,
    fields: [{ id: id + "-key", slug: "code", name: column, type: "text" }],
  });
  const tables = [table("a", "零件", "编码"), table("b", "质量问题", "编号")];
  tables[0].fields.push({
    id: "link1",
    name: "涉及",
    slug: "reference",
    type: "relation",
    target: "b",
    multiple: false,
  });
  return { draft: { concepts: [a, b], relations: [rel] }, tables };
}
describe("mapping proposals", () => {
  it("matches alias, key and direction without modifying the draft", () => {
    const { draft, tables } = sample();
    const result = mappingSuggestions(draft, tables);
    expect(result.issues).toEqual([]);
    expect(result.draft.concepts[0]).toMatchObject({
      base: "a",
      strict: false,
      mapping: { part: "a-key", link: "link1" },
    });
    expect(result.draft.concepts[1].mapping).toEqual({ number: "b-key" });
    expect(draft.concepts[0].base).toBe("");
    expect(mappingSuggestions(result.draft, tables).changes).toEqual([]);
  });
  it("does not guess among duplicate names or incompatible key types", () => {
    const { draft, tables } = sample();
    tables[1].fields[0].type = "number";
    tables.push({ ...tables[0], id: "duplicate" });
    const result = mappingSuggestions(draft, tables);
    expect(result.changes).toHaveLength(0);
    expect(result.issues).toHaveLength(2);
  });
  it("preserves manual fields and skips the wrong relation endpoint", () => {
    const { draft, tables } = sample();
    draft.concepts[0].base = "a";
    draft.concepts[0].mapping.part = "manual";
    tables[0].fields[1].target = "a";
    expect(mappingSuggestions(draft, tables).draft.concepts[0].mapping).toEqual({ part: "manual" });
  });
  it("does not reuse a single table for two concepts", () => {
    const { draft, tables } = sample();
    draft.concepts[1].aliases = "零件";
    expect(mappingSuggestions(draft, tables.slice(0, 1)).changes).toHaveLength(0);
  });
});
describe("incremental manifests", () => {
  const block = { document: "d", chunk: "c", revision: 1, index: 1, digest: "h", ready: true };
  it("detects digest changes without a revision bump and ignores replays", () => {
    expect(compareBlocks([block], [block], []).changes).toHaveLength(0);
    expect(compareBlocks([block], [{ ...block, digest: "x" }], []).counts.updated).toBe(1);
  });
  it("distinguishes disappearance, disabling and re-enabling", () => {
    expect(compareBlocks([block], [], []).counts.removed).toBe(1);
    expect(
      compareBlocks([block], [], [{ id: "d", digest: "d", ready: false }]).counts.disabled,
    ).toBe(1);
    expect(compareBlocks([{ ...block, ready: false }], [block], []).counts.added).toBe(1);
  });
});
