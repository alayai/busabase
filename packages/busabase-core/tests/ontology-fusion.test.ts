import { expect, it } from "vitest";
import { fuse, type Feed } from "../src/domains/ontology/fusion";
import { baseConcept, baseProp, edge } from "../src/domains/ontology/discovery";
import type { Model, Row } from "../src/domains/ontology/model";
import { executeIntent, intentSchema } from "../src/domains/ontology/query";
const c = baseConcept("po", "订单"),
  vendor = baseConcept("vendor", "供方");
c.props = [baseProp("num", "单号", "text", true), baseProp("fee", "金额", "number")];
vendor.props = [baseProp("site", "站点", "text", true), baseProp("code", "编号", "text", true)];
const m: Model = {
  concepts: [c, vendor],
  relations: [edge("link", "po", "vendor", "采购自", "供应")],
  measures: [
    { id: "price", concept: "po", field: "fee", fn: "sum", unit: "元", label: "订单总价" },
  ],
};
const local: Row[] = [
  { id: "w", concept: "vendor", head: "local", values: { code: "V", site: "A" } },
  { id: "one", concept: "po", head: "local", values: { num: "PO-1", fee: 20, link: "w" } },
];
function feed(id: string, site: string, num: string, fee: string): Feed {
  return {
    id,
    name: id,
    tables: [
      { concept: "po", rows: [{ values: { num, fee }, links: { link: [site, "V"] } }] },
      { concept: "vendor", rows: [{ values: { site, code: "V" }, links: {} }] },
    ],
  };
}
it("uses the full composite key and merges equivalent rows only once", () => {
  const a = feed("a", "A", "po-1", "20.00"),
    b = feed("b", "B", "PO-2", "20");
  const before = structuredClone(local);
  const result = fuse(m, local, [a, b], true);
  expect(result.summary).toMatchObject({ duplicates: 2, unique: 4, conflicts: [] });
  expect(result.provenance.get("one")).toEqual(["workspace", "a"]);
  expect(local).toEqual(before);
  const answer = executeIntent(
    m,
    result.rows,
    intentSchema.parse({ metric: "price", group: "site" }),
  ).answer;
  expect(answer.value).toBe(40);
  expect(answer.groups?.map((g) => g.key).sort()).toEqual(["A", "B"]);
});
it("reports differing data or join targets without exposing values", () => {
  const x = fuse(m, local, [feed("b", "B", "PO-1", "999")], true);
  expect(x.summary.conflicts[0].fields).toEqual(["金额", "采购自"]);
  expect(JSON.stringify(x.summary)).not.toContain("999");
});
it("prevents partial and orphan joins", () => {
  const a = feed("a", "A", "PO-9", "12");
  a.tables[0].rows[0].links.link = ["A", null];
  expect(() => fuse(m, local, [a], false)).toThrow("EXTERNAL_KEY");
  a.tables[0].rows[0].links.link = ["B", "V"];
  expect(() => fuse(m, local, [a], false)).toThrow("EXTERNAL_ORPHAN");
});
it("rejects repeated keys within one upstream and unsafe precision", () => {
  const a = feed("a", "A", "PO-9", "12");
  a.tables[0].rows.push(a.tables[0].rows[0]);
  expect(() => fuse(m, [], [a], false)).toThrow("EXTERNAL_DUPLICATE_KEY");
  for (const fee of ["9007199254740993", "123.123456789123456789"])
    expect(() => fuse(m, [], [feed("a", "A", "PO-1", fee)], false)).toThrow("EXTERNAL_PRECISION");
});
it("respects external-only mode without local record ids", () => {
  const x = fuse(m, local, [feed("a", "A", "PO-1", "80")], false);
  expect(x.summary.unique).toBe(2);
  expect(x.provenance.has("one")).toBe(false);
  expect(x.rows.every((row) => row.id !== "one" && row.id !== "w")).toBe(true);
});
