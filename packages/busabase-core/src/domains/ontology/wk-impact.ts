import { hashId, type Proposal } from "./discovery";
import { references, sentences, type EvidenceWindow } from "./ai-evidence";
import { canonical, normalize, propsOf, type Model, type Filter, type Metric, type Prop } from "./model";
import type { BlockChange } from "./wk-delta";

export type Impact = {
  id: string;
  label: string;
  path: string;
  field: string;
  prior: string;
  current: string;
  proposed: string;
  state:
    | "review"
    | "locked"
    | "ignored"
    | "manual"
    | "ambiguous"
    | "unavailable"
    | "missing"
    | "unchanged";
  proof?: { start: number; end: number };
};
export type ImpactSource = {
  report: Proposal;
  locks: string[];
  ignored: string[];
  baseline?: Model;
  superseded?: ReadonlySet<string>;
};
type ObjectValue = Record<string, unknown>;
type Slot = {
  id: string;
  item: ObjectValue;
  label: string;
  field: string;
  name: string;
  value: unknown;
  start: number;
  end: number;
};
export type ChangeWindow = EvidenceWindow;
const display = (v: unknown) =>
  typeof v === "boolean"
    ? v
      ? "是"
      : "否"
    : v === undefined
      ? "未定义"
      : typeof v === "string"
        ? v
        : canonical(v);
const terms = (name: string, aliases = "") =>
  [name, ...aliases.split(/[,，、;；\n]/)].map(normalize).filter(Boolean);
function units(m: Model) {
  const map = new Map<string, ObjectValue>();
  for (const c of m.concepts) {
    map.set(c.id, c);
    for (const p of c.props) map.set(p.id, p);
  }
  for (const x of [...m.relations, ...(m.measures ?? [])]) map.set(x.id, x);
  return map;
}

// Filters compare stored values before aggregation divides by 10^scale.
// Scale belongs to the measured field, never to a different filter column.
function storedThreshold(d: Metric, p: Prop, literal: string, magnitude = "", unit = "") {
  const scale = d.field === p.id ? d.scale ?? 0 : 0;
  if (!unit && (scale || (magnitude && p.unit))) return;
  if (unit === "元") {
    if (d.field === p.id && d.currency && d.currency !== "CNY") return;
    const yuan = d.field === p.id && (d.currency === "CNY" || d.unit === "元" || d.unit === "CNY");
    if (p.unit !== "元" && !(yuan && (!p.unit || (p.unit === "分" && scale === 2)))) return;
    if (scale && d.unit && !["CNY", "元"].includes(d.unit)) return;
  } else if (unit && unit !== p.unit) return;
  const [whole, fraction = ""] = literal.split(".");
  const digits = BigInt(whole + fraction);
  const power = scale + (magnitude === "万" ? 4 : magnitude === "亿" ? 8 : 0) - fraction.length;
  const numerator = digits * 10n ** BigInt(Math.max(power, 0));
  const denominator = 10n ** BigInt(Math.max(-power, 0));
  if (numerator > BigInt(Number.MAX_SAFE_INTEGER)) return;
  if (scale && numerator % denominator !== 0n) return;
  return String(Number(numerator) / Number(denominator));
}

// Only accept explicit, single-clause statements with a resolved owner and target.
export function readSlots(m: Model, window: ChangeWindow) {
  const slots: Slot[] = [];
  for (const line of sentences([window])) {
    if (line.match.polarity === "uncertain") continue;
    const text = line.text.replace(/[。！？!?；;]$/u, "").trim();
    // Match names on normalized text, but copy case-sensitive values from the source.
    const original = line.original.trim().replace(/[。！？!?；;]$/u, "").trim();
    if (/并非|禁止|否认|未确认|尚未|例如|假设|是否|原先|曾经|原来|不再|[?？]/u.test(line.text))
      continue;
    const put = (
      item: { id: string } & ObjectValue,
      label: string,
      field: string,
      name: string,
      value: unknown,
    ) => {
      slots.push({
        id: item.id,
        item,
        label,
        field,
        name,
        value,
        start: line.match.start,
        end: line.match.end,
      });
    };
    for (const c of m.concepts) {
      const owner = terms(c.label, c.aliases)
        .sort((a, b) => b.length - a.length)
        .find((t) => text.startsWith(t));
      if (
        !owner ||
        m.concepts.some((other) => other !== c && terms(other.label, other.aliases).includes(owner))
      )
        continue;
      const tail = text.slice(owner.length).replace(/^的/, "").trim();
      const alias = /^(?:又称|别名为|简称)/u.test(tail)
        ? original.match(/(?:又称|别名为|简称)([\p{L}\p{N}_-]{1,36})$/u)?.[1] : undefined;
      if (alias && !m.concepts.some((other) => terms(other.label, other.aliases).includes(normalize(alias)))) {
        const next = [c.aliases, alias].filter(Boolean).join("、");
        if (next.length <= 100) put(c, c.label, "aliases", "别名", next);
      }
      for (const p of c.props) {
        const prop = normalize(p.label);
        const value = tail.startsWith(prop) ? tail.slice(prop.length).trim() : "";
        const label = c.label + " · " + p.label;
        if (/^(?:为)?(?:必填|必须填写|不能为空|不得为空)$/.test(value))
          put(p, label, "required", "必填", true);
        if (!p.key && /^(?:为)?(?:可选|选填|可留空|允许为空|非必填)$/.test(value))
          put(p, label, "required", "必填", false);
        if (p.kind === "number") {
          const unit = /^(?:的)?单位(?:为|是)/u.test(value)
            ? original.match(/单位(?:为|是)([\p{L}%％/]{1,12})$/u)?.[1] : undefined;
          if (unit) put(p, label, "unit", "单位", unit);
        }
      }
      for (const r of m.relations.filter((x) => x.from === c.id)) {
        const target = m.concepts.find((x) => x.id === r.to);
        if (!target) continue;
        for (const to of terms(target.label, target.aliases)) {
          if (
            m.concepts.some(
              (other) => other !== target && terms(other.label, other.aliases).includes(to),
            )
          )
            continue;
          const verb = normalize(r.label);
          const label = [c.label, r.label, target.label].join(" → ");
          for (const prefix of ["必须", "可以", "允许", "只能", "可", ""]) {
            if (!tail.startsWith(prefix + verb)) continue;
            const right = tail.slice(prefix.length + verb.length);
            if (!["多个", "多条", "一个", "一条", "单个"].some((q) => right === q + to)) continue;
            const many = right.startsWith("多");
            if (!(many && r.oneToOne)) put(r, label, "many", "多值", many);
            if (prefix === "必须") put(r, label, "min", "最少关联数", 1);
          }
        }
      }
    }
    for (const d of m.measures ?? []) {
      const c = m.concepts.find((x) => x.id === d.concept);
      if (!c) continue;
      const prefix = terms(d.label, d.aliases).find((t) => text.startsWith(t));
      if (
        !prefix ||
        m.measures?.some(
          (other) => other !== d && terms(other.label, other.aliases).includes(prefix),
        )
      )
        continue;
      const tail = text
        .slice(prefix.length)
        .replace(/^(?:仅统计|统计|只计入|仅计入|的条件为|的筛选条件为)/, "")
        .trim();
      for (const p of propsOf(m, c).filter((p) => p.kind === "number")) {
        const field = normalize(p.label);
        if (!tail.startsWith(field)) continue;
        const match = tail
          .slice(field.length)
          .trim()
          .match(
            /^(超过|大于|低于|小于|>|<)\s*(\d{1,12}(?:\.\d{1,6})?)\s*(万|亿)?(元|件|个|吨|天)?$/u,
          );
        if (!match) continue;
        const op = ["超过", "大于", ">"].includes(match[1]) ? "gt" : "lt";
        const n = storedThreshold(d, p, match[2], match[3], match[4]);
        if (n === undefined) continue;
        const filters = d.filters ?? [];
        if (filters.filter((f) => f.field === p.id && f.op === op).length !== 1) continue;
        const value = filters.map(
          (f): Filter => (f.field === p.id && f.op === op ? { ...f, value: n } : f),
        );
        put(d, d.label + " · " + p.label, "filters", "指标筛选条件", value);
      }
    }
  }
  return slots;
}

export function impactPlan(
  draft: Model,
  origin: ImpactSource,
  change: BlockChange,
  source: string,
  window?: ChangeWindow,
) {
  const ai = origin.report.ai;
  const model = structuredClone(draft);
  const rows: Impact[] = [];
  const changes = new Map<string, () => void>();
  if (!ai?.applied) return { model, rows, changes };
  const indexes = new Set(
    references(ai).flatMap((ref, i) =>
      ref.source === source &&
      ref.document === change.document &&
      ref.chunk === change.chunk &&
      (!window || ref.start === window.evidence.start)
        ? [i]
        : [],
    ),
  );
  if (!indexes.size) return { model, rows, changes };
  const applied = new Set(ai.applied.paths.map((p) => p.split("/")[0]));
  const known = units(origin.baseline ?? origin.report.model);
  const basis = new Map(
    ai.basis?.filter((b) => b.matches.some((x) => indexes.has(x.index))).map((b) => [b.id, b]),
  );
  const current = units(model);
  const slots = window ? readSlots(model, window) : [];
  const fields = new Map<string, Slot[]>();
  for (const s of slots) {
    if (!applied.has(s.id) || !known.has(s.id) || !basis.has(s.id)) continue;
    const path = s.id + "/" + s.field;
    if (origin.superseded?.has(path)) continue;
    if (!ai.applied.paths.includes(s.id + "/*") && !ai.applied.paths.includes(path)) continue;
    const group = fields.get(path) ?? [];
    group.push(s);
    fields.set(path, group);
  }
  const matched = new Set<string>();
  for (const [path, group] of fields) {
    const s = group[0];
    const prior = known.get(s.id)?.[s.field],
      now = s.item[s.field];
    const state = origin.locks.some((k) => [path, s.id, s.id + "/*"].includes(k))
      ? "locked"
      : origin.ignored.includes(hashId(path, canonical(s.value ?? null)))
        ? "ignored"
        : basis.get(s.id)?.conflict || group.some((v) => canonical(v.value) !== canonical(s.value))
          ? "ambiguous"
          : canonical(now) === canonical(s.value)
            ? "unchanged"
            : canonical(prior) !== canonical(now)
              ? "manual"
              : "review";
    matched.add(s.id);
    rows.push({
      id: s.id,
      label: s.label,
      path,
      field: s.name,
      prior: display(prior),
      current: display(now),
      proposed: state === "ambiguous" ? "多条规定不一致" : display(s.value),
      state,
      proof: { start: s.start, end: s.end },
    });
    if (state === "review")
      changes.set(path, () => {
        s.item[s.field] = s.value;
      });
  }
  for (const item of basis.values()) {
    if (
      !applied.has(item.id) ||
      matched.has(item.id) ||
      !item.matches.some((x) => indexes.has(x.index))
    )
      continue;
    const live = current.get(item.id);
    rows.push({
      id: item.id,
      label: item.label,
      path: item.id + "/*",
      field: "来源依据",
      prior: "已采纳",
      current: live ? "已定义" : "已移除",
      proposed: window ? "核实是否需要修订" : "请核实原文状态",
      state: !live ? "missing" : window ? "ambiguous" : "unavailable",
    });
  }
  return { model, rows, changes };
}
