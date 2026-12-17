import { normalize, type Model } from "./model";
import type { Proposal } from "./discovery";

const tokens = (label: string, aliases = "") =>
  [label, ...aliases.split(/[,，、;；\n]/)].map(normalize).filter(Boolean);
function similarity(a: string, b: string) {
  if (a === b) return 1;
  const clean = (s: string) =>
    normalize(s)
      .replace(/编号|编码|代码|代号/g, "号")
      .replace(/名称|名字/g, "名")
      .replace(/[\s_-]/g, "");
  const x = new Set(clean(a)),
    y = new Set(clean(b));
  return (2 * [...x].filter((t) => y.has(t)).length) / (x.size + y.size || 1);
}
export function assess(report: Proposal, draft: Model) {
  const ai = report.ai;
  if (!ai) return;
  const m = report.model;
  for (const b of ai.basis ?? []) {
    const reasons: string[] = [];
    const names = new Set<string>();
    const c = m.concepts.find((c) => c.id === b.id);
    if (c)
      for (const other of [...m.concepts, ...draft.concepts]) {
        if (c.id === other.id) continue;
        if (
          tokens(c.label, c.aliases).some((x) =>
            tokens(other.label, other.aliases).some((y) => similarity(x, y) >= 0.8),
          )
        )
          names.add(other.label);
      }
    for (const owner of m.concepts) {
      const p = owner.props.find((p) => p.id === b.id);
      if (!p) continue;
      const local = draft.concepts.find(
        (x) => x.id === owner.id || normalize(x.label) === normalize(owner.label),
      );
      for (const other of [...owner.props, ...(local?.props ?? [])])
        if (p.id !== other.id && similarity(p.label, other.label) >= 0.8)
          names.add(owner.label + " · " + other.label);
    }
    if (names.size) b.related = [...names].slice(0, 8);
    const link = m.relations.find((r) => r.id === b.id);
    if (link) {
      const reverse = m.relations.find(
        (r) =>
          r.id !== link.id &&
          r.from === link.to &&
          r.to === link.from &&
          normalize(r.label) === normalize(link.inverse),
      );
      if (reverse) b.conflict ??= "存在方向相反的同义关系，需核对是否重复";
    }
    const positive = b.matches.filter((h) => h.polarity === "positive" && !h.semantic);
    let score = 10;
    if (b.column) {
      score += 35;
      reasons.push("目录直接映射 +35");
    } else if (b.dependencies?.length) {
      score += 15;
      reasons.push("关联目录 +15");
    }
    if (positive.length) {
      score += 20;
      reasons.push("原句提及 +20");
    }
    if (new Set(positive.map((h) => h.index)).size >= 2) {
      score += 10;
      reasons.push("多个窗口 +10");
    }
    if (b.rules?.some((r) => r.status === "supported")) {
      score += 25;
      reasons.push("明确规则 +25");
    }
    if (names.size) {
      score -= 15;
      reasons.push("相似命名 −15");
    }
    if (b.conflict) {
      score = Math.min(score, 25);
      reasons.push("存在冲突，上限 25");
    }
    b.confidence = { score: Math.max(0, Math.min(100, score)), reasons: ["基础分 10", ...reasons] };
  }
}
// Reuse reviewed user edits only for the same stable IDs and source set.
// Never change physical bindings, keys, data types or constraints.
export function reuseCorrections(next: Proposal, prior: Proposal, draft: Model) {
  if (!prior.ai?.applied || !next.ai) return;
  const accepted = new Set(prior.ai.applied.paths);
  const notes: string[] = [];
  for (const item of [...next.model.concepts, ...(next.model.measures ?? [])]) {
    const old = [...prior.model.concepts, ...(prior.model.measures ?? [])].find(
      (x) => x.id === item.id,
    );
    const current = [...draft.concepts, ...(draft.measures ?? [])].find((x) => x.id === item.id);
    if (!old || !current) continue;
    for (const field of ["description", "aliases"] as const) {
      if (!accepted.has(item.id + "/*") && !accepted.has(item.id + "/" + field)) continue;
      if (current[field] === old[field] || !current[field] || current[field] === item[field])
        continue;
      if (
        field === "aliases" &&
        next.ai.basis?.find((b) => b.id === item.id)?.rules?.some((r) => r.label.includes("别名"))
      )
        continue;
      item[field] = current[field];
      notes.push(item.label + " · " + (field === "aliases" ? "别名" : "说明"));
    }
  }
  next.ai.corrections = notes;
}
export function evaluateQuality(
  predicted: string[],
  expected: string[],
  offered: number,
  adopted: number,
) {
  const labels = (xs: string[]) => new Set(xs.map(normalize).filter(Boolean));
  const a = labels(predicted),
    b = labels(expected);
  const correct = [...a].filter((t) => b.has(t)).length;
  if (
    !Number.isSafeInteger(offered) ||
    !Number.isSafeInteger(adopted) ||
    adopted < 0 ||
    adopted > offered
  )
    throw Error("INVALID_SAMPLE");
  return {
    correct,
    predicted: a.size,
    expected: b.size,
    precision: a.size ? correct / a.size : null,
    recall: b.size ? correct / b.size : null,
    adoption: offered ? adopted / offered : null,
    missing: [...b].filter((k) => !a.has(k)),
    extra: [...a].filter((k) => !b.has(k)),
  };
}
export function qualityKeys(m: Model) {
  const label = (id: string) => m.concepts.find((c) => c.id === id)?.label ?? "";
  return [
    ...m.concepts.flatMap((c) => [
      "对象/" + c.label,
      ...c.props.map((p) =>
        [
          "属性",
          c.label,
          p.label,
          p.kind,
          p.key ? "键" : "普通",
          p.required ? "必填" : "选填",
        ].join("/"),
      ),
    ]),
    ...m.relations.map((r) =>
      ["关系", label(r.from), r.label, label(r.to), r.many ? "多" : "一", r.min].join("/"),
    ),
    ...(m.measures ?? []).map((d) =>
      [
        "指标",
        d.label,
        label(d.concept),
        m.concepts.find((c) => c.id === d.concept)?.props.find((p) => p.id === d.field)?.label,
        d.fn,
        ...(d.numerator ? [d.numerator.op, d.numerator.value] : []),
      ].join("/"),
    ),
  ];
}
