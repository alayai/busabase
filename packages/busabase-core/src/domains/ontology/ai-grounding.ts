import { buildBasis, sentences } from "./ai-evidence";
import { hashId, type EvidenceMatch, type Proposal } from "./discovery";
import { canonical, modelSchema, normalize, validate, type Model, type Metric } from "./model";
import { readSlots, type ChangeWindow } from "./wk-impact";

type Rule = { id: string; label: string; match: EvidenceMatch; conflict?: string };
const keyIds = (c: Model["concepts"][number]) => c.props.filter((p) => p.key).map((p) => p.id);
export function incompleteIdentity(suggested: Model, applied: Model, paths: string[]) {
  const selected = new Set(paths);
  for (const c of suggested.concepts) {
    const keys = keyIds(c);
    const live = applied.concepts.find((t) => t.id === c.id);
    if (
      !live ||
      keys.length < 2 ||
      !(
        selected.has(c.id + "/*") ||
        c.props.some(
          (p) =>
            selected.has(p.id + "/key") ||
            (keys.includes(p.id) &&
              (selected.has(p.id + "/*") || selected.has(p.id + "/required"))),
        )
      )
    )
      continue;
    if (canonical(keys) !== canonical(keyIds(live)) || live.props.some((p) => p.key && !p.required))
      return c.label;
  }
}

// A binding always originates in the catalog. The document can constrain a
// proposed model, but it cannot supply physical identifiers or executable text.
export function groundProposal(report: Proposal, contexts: ChangeWindow[], catalog?: Model) {
  const ai = report.ai;
  if (!ai) return;
  const m = report.model,
    rules: Rule[] = [];
  const allLines = sentences(contexts);
  const lines = allLines.filter(
    (l) => l.match.polarity === "positive" && !/例如|原来|原先|假设|曾经|是否|[?？]/.test(l.text),
  );
  const body = (s: string) => s.replace(/[。!！;；]$/u, "").trim();
  const name = (id: string) => m.concepts.find((c) => c.id === id)?.label;
  const metrics = new Map<string, { item: Metric; match: EvidenceMatch }[]>();
  for (const c of m.concepts) {
    const trusted = catalog?.concepts.find((v) => v.id === c.id);
    const identities: { ids: string[]; label: string; match: EvidenceMatch }[] = [];
    for (const line of lines) {
      const text = body(line.text);
      const owner = normalize(c.label);
      if (text.startsWith(owner)) {
        const declaration = text
          .slice(owner.length)
          .match(
            /^(?:按|以|用|使用)(.{1,90}?)(?:作为|为|进行)?(?:复合业务键|组合业务键|联合唯一键|复合键|业务键|唯一标识)$/u,
          );
        if (declaration) {
          const parts = declaration[1].split(/[和与、+及,]/u).map(normalize);
          const fields = parts.map((n) => c.props.find((p) => normalize(p.label) === n));
          if (parts.length <= 8 && new Set(parts).size === parts.length && fields.every(Boolean)) {
            identities.push({
              ids: fields.map((p) => p!.id),
              label:
                (parts.length > 1 ? "复合业务键" : "业务键") +
                " · " +
                fields.map((p) => p!.label).join(" + "),
              match: line.match,
            });
          }
        }
      }
      // Require a complete declarative formula and an exact object/field match.
      const ratio = text.match(
        /^指标([\p{L}\p{N}_-]{1,40}?)(?:定义为|等于|为)(.+?)等于([\p{L}\p{N}_-]{1,36})的占比$/u,
      );
      if (ratio && !c.abstract) {
        const field = c.props.find((p) =>
          [owner + normalize(p.label), owner + "的" + normalize(p.label)].includes(ratio[2]),
        );
        if (field && (field.kind === "text" || field.kind === "select")) {
          const value =
            field.kind === "select"
              ? field.choices.find((x) => normalize(x) === ratio[3])
              : line.original.match(/等于([\p{L}\p{N}_-]{1,36})的占比/u)?.[1];
          if (value) {
            const key = ratio[1],
              group = metrics.get(key) ?? [];
            group.push({
              item: {
                id: hashId("ai-v1", "metric", owner, key),
                label: key,
                concept: c.id,
                field: field.id,
                fn: "ratio",
                unit: "%",
                numerator: { field: field.id, op: "eq", value },
              },
              match: line.match,
            });
            metrics.set(key, group);
          }
        }
        continue;
      }
      const formula = text.match(
        /^指标([\p{L}\p{N}_-]{1,40}?)(?:定义为|等于|为)(.+?)的(总和|合计|平均值|计数)$/u,
      );
      if (!formula || c.abstract) continue;
      const field = c.props.find((p) =>
        [owner + normalize(p.label), owner + "的" + normalize(p.label)].includes(formula[2]),
      );
      if (!field) continue;
      const fn = formula[3] === "计数" ? "count" : formula[3] === "平均值" ? "avg" : "sum";
      if (fn !== "count" && field.kind !== "number") continue;
      const label = formula[1];
      const group = metrics.get(label) ?? [];
      group.push({
        match: line.match,
        item: {
          id: hashId("ai-v1", "metric", owner, label),
          concept: c.id,
          label,
          fn,
          field: field.id,
          unit: fn === "count" ? "" : field.unit,
        },
      });
      metrics.set(label, group);
    }
    if (!identities.length) continue;
    const first = identities[0].ids;
    const disagreement = identities.some((v) => canonical(v.ids) !== canonical(first));
    const fixed = trusted ? keyIds(trusted) : [];
    const conflict = disagreement
      ? "文档中的业务键不一致"
      : fixed.length && canonical(fixed) !== canonical(first)
        ? "文档业务键与目录不一致，保留目录键"
        : undefined;
    if (!conflict && !fixed.length) {
      const ordered = first.map((id) => c.props.find((p) => p.id === id)!);
      c.props = [...ordered, ...c.props.filter((p) => !first.includes(p.id))];
      for (const p of c.props) {
        p.key = first.includes(p.id);
        if (p.key) p.required = true;
      }
    }
    for (const v of identities) {
      for (const id of new Set([c.id, ...v.ids, ...keyIds(c)]))
        rules.push({ id, label: v.label, match: v.match, conflict });
    }
  }
  for (const [label, group] of metrics) {
    const first = group[0].item;
    const existing = m.measures?.find((v) => normalize(v.label) === label);
    const target = existing ?? first;
    const conflict = group.some(
      ({ item }) =>
        item.concept !== target.concept ||
        item.field !== target.field ||
        item.fn !== target.fn ||
        canonical(item.numerator) !== canonical(target.numerator),
    );
    if (!existing) {
      if (conflict || (m.measures?.length ?? 0) >= 100) {
        report.loss.push(label + " · 无法唯一确定指标口径，请人工核对");
        for (const { item, match } of group)
          rules.push({
            id: item.field,
            label: label + " · " + item.fn,
            match,
            conflict: "文档中的指标口径不一致或超出数量上限",
          });
        continue;
      }
      (m.measures ??= []).push(first);
    }
    for (const { item, match } of group) {
      const c = m.concepts.find((c) => c.id === item.concept)!;
      const p = c.props.find((p) => p.id === item.field)!;
      rules.push({
        id: target.id,
        label:
          c.label +
          " · " +
          p.label +
          " · " +
          { sum: "合计", avg: "平均值", count: "计数", ratio: "比率" }[item.fn],
        match,
        conflict: conflict ? "指标口径不一致，请复核统计字段和聚合方式" : undefined,
      });
    }
  }
  const slots = contexts.flatMap((w, index) => readSlots(m, w).map((slot) => ({ ...slot, index })));
  for (const r of m.relations) {
    const from = m.concepts.find((c) => c.id === r.from),
      to = m.concepts.find((c) => c.id === r.to);
    if (!from || !to || from === to) continue;
    for (const line of lines) {
      const text = body(line.text);
      if (!text.startsWith(normalize(to.label))) continue;
      const tail = text.slice(normalize(to.label).length);
      for (const prefix of ["必须", "可以", "允许", "只能", "可", ""]) {
        if (!tail.startsWith(prefix + normalize(r.label))) continue;
        const end = tail.slice(prefix.length + normalize(r.label).length);
        if (
          ["一个", "多个", "一条", "多条", "单个"].some((x) => end === x + normalize(from.label))
        ) {
          rules.push({
            id: r.id,
            label: [to.label, r.label, from.label].join(" → "),
            match: line.match,
            conflict: "文档方向与建议相反，需复核关系端点",
          });
          break;
        }
      }
    }
  }
  const groups = new Map<string, typeof slots>();
  for (const s of slots) {
    const key = s.id + "/" + s.field;
    const group = groups.get(key) ?? [];
    group.push(s);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const s = group[0];
    const prop = catalog?.concepts.flatMap((c) => c.props).find((p) => p.id === s.id);
    const rel = catalog?.relations.find((r) => r.id === s.id);
    const conflict = group.some((v) => canonical(v.value) !== canonical(s.value))
      ? "文档规则不一致，请逐项复核"
      : (prop?.required && s.field === "required" && s.value === false) ||
          (rel && canonical(rel[s.field as keyof typeof rel]) !== canonical(s.value))
        ? "原文与目录约束不一致，保留目录约束"
        : undefined;
    if (!conflict) s.item[s.field] = s.value;
    for (const v of group) {
      const match = allLines.find(
        (l) => l.match.index === v.index && l.match.start === v.start,
      )!.match;
      rules.push({
        id: v.id,
        label:
          v.name +
          " · " +
          (typeof v.value === "boolean" ? (v.value ? "是" : "否") : String(v.value)),
        match: { ...match, index: v.index },
        conflict,
      });
    }
  }
  report.model = modelSchema.parse(m);
  if (validate(report.model).some((e) => e.code !== "MISSING_KEY")) throw Error("AI_INVALID");
  const before = ai.basis;
  ai.basis = buildBasis(report, contexts);
  for (const b of ai.basis) {
    const old = before?.find((v) => v.id === b.id);
    b.conflict ??= old?.conflict;
    const evidence = rules.filter((r) => r.id === b.id);
    if (evidence.length)
      b.rules = evidence.map((r) => ({
        label: r.label,
        match: r.match,
        status: r.conflict ? "conflict" : "supported",
      }));
    b.conflict ??= evidence.find((r) => r.conflict)?.conflict;
    const byPosition = new Map<string, EvidenceMatch>();
    for (const ref of [...evidence.map((r) => r.match), ...(old?.matches ?? []), ...b.matches]) {
      const key = ref.index + "/" + ref.start;
      if (!byPosition.has(key)) byPosition.set(key, ref);
    }
    b.matches = Array.from(byPosition.values());
    const link = m.relations.find((r) => r.id === b.id);
    const metric = m.measures?.find((d) => d.id === b.id);
    const concept = m.concepts.find((c) => c.id === b.id);
    const ids = link
      ? [link.from, link.to]
      : metric
        ? [metric.concept, metric.field]
        : concept
          ? keyIds(concept)
          : [];
    const dependencies = ids.flatMap((id) => {
      const column = report.sourceMap?.[id];
      const label = name(id) ?? m.concepts.flatMap((c) => c.props).find((p) => p.id === id)?.label;
      return column && label ? [{ label, column }] : [];
    });
    if (dependencies.length) b.dependencies = dependencies;
  }
}
