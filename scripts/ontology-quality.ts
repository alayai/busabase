// Synthetic regression corpus. Keep human-labeled holdout evidence separate.
import { strict as assert } from "node:assert";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { suggest, templateSchema } from "../packages/busabase-core/src/domains/ontology/knowledge";
import { modelSchema, type Row } from "../packages/busabase-core/src/domains/ontology/model";

const build = readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
const example = JSON.parse(readFileSync("docs/ontology/examples/quality-model.json", "utf8"));
const model = modelSchema.parse(example.model);
const rows: Row[] = [];
for (let i = 1; i <= 20; i++) {
  rows.push({
    id: "m" + i,
    concept: "material",
    head: "v1",
    values: { code: "M" + i, label: "系列" + Math.ceil(i / 2) + "型" },
  });
  rows.push({ id: "q" + i, concept: "issue", head: "v1", values: { issue_no: "Q" + i } });
}
const template = templateSchema.parse({
  predicates: ["involves"],
  terms: { involves: ["关联", "对应"] },
});
const results = [];
let tp = 0,
  fp = 0,
  fn = 0,
  misses = 0;
for (let i = 1; i <= 20; i++) {
  const q = 21 - i,
    verb = ["涉及", "对应", "关联"][i % 3];
  const sample = [
    ["positive", "📦 M" + i + " " + verb + " Q" + q + "。"],
    ["negative", "M" + i + " 不涉及 Q" + q + "。"],
    ["uncertain", "记录显示 M" + i + " 可能涉及 Q" + q + "。"],
    ["ambiguous", "系列" + Math.ceil(i / 2) + "型 对应 Q" + q + "。"],
    ["unrelated", "检验批次 " + i + " 无需登记。"],
    ["alternative", "质检报告 Q" + q + " 涉及物料 M" + i + "。"],
  ];
  for (const [kind, text] of sample) {
    const part = {
      text,
      document: "d" + kind + i,
      chunk: "k" + i,
      method: "doc",
      truncated: false,
      revision: "1",
    };
    const { output } = suggest(model, rows, part, template);
    const claim = output[0]?.claim;
    const unique =
      !!claim &&
      claim.subject === "m" + i &&
      claim.object === "q" + q &&
      claim.predicate === "involves" &&
      output.length === 1 &&
      text.slice(output[0].start, output[0].end) === text;
    const wants = kind === "positive" || kind === "alternative";
    const positive = !!claim && claim.polarity === "positive" && !claim.issue;
    if (wants && positive && unique) tp++;
    else {
      if (wants) fn++;
      if (positive) fp++;
    }
    const ok =
      kind === "ambiguous"
        ? claim?.left.length === 2 && !claim.subject
        : kind === "unrelated"
          ? !output.length
          : unique && claim?.polarity === (wants ? "positive" : kind);
    if (!ok) misses++;
    results.push({ kind, document: part.document, text, matched: !!ok });
  }
}
const report = {
  build,
  type: "synthetic",
  count: results.length,
  tp,
  fp,
  fn,
  precision: tp / (tp + fp),
  recall: tp / (tp + fn),
  misses,
  results,
};
mkdirSync(".tmp/evidence/release", { recursive: true });
writeFileSync(".tmp/evidence/release/quality.json", JSON.stringify(report, null, 2));
assert.equal(misses, 0);
assert.equal(tp, 40);
assert.equal(fp, 0);
assert.equal(fn, 0);
console.log(
  "PASS",
  report.count,
  "synthetic examples",
  tp,
  "positive claims",
  fp,
  "false positives",
  fn,
  "misses",
);
