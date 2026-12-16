import { z } from "zod";

const ident = z.string().regex(/^[a-z][a-z0-9_-]{0,60}$/);
const label = z.string().max(100);
const ref = z.string().max(150);
const prop = z.object({
  id: ident,
  label,
  kind: z.enum(["text", "number", "date", "checkbox", "select"]),
  required: z.boolean(),
  key: z.boolean(),
  unique: z.boolean().default(false),
  unit: label.default(""),
  choices: z.array(label).max(100).default([]),
  initial: label.default(""),
});
const concept = z.object({
  id: ident,
  label,
  description: z.string().max(2000).default(""),
  aliases: label.default(""),
  abstract: z.boolean().default(false),
  parent: ref.default(""),
  props: z.array(prop).max(100),
  base: ref.default(""),
  mapping: z.record(ident, ref).default({}),
  strict: z.boolean().default(false),
});
const relation = z.object({
  id: ident,
  label,
  from: ident,
  to: ident,
  inverse: label,
  min: z.union([z.literal(0), z.literal(1)]),
  many: z.boolean(),
  oneToOne: z.boolean().default(false),
  self: z.boolean().default(false),
});
const condition = z.object({
  field: ident,
  value: label.min(1),
  op: z.enum(["eq", "ne", "gt", "lt"]),
});
const metric = z.object({
  id: ident,
  label,
  concept: ident,
  field: ident,
  fn: z.enum(["sum", "count", "avg", "ratio"]),
  filters: z.array(condition).max(8).optional(),
  numerator: condition.optional(),
  timeField: ident.optional(),
  currencyField: ident.optional(),
  currency: label.optional(),
  scale: z.number().int().min(0).max(6).optional(),
  steward: label.optional(),
  aliases: label.optional(),
  description: z.string().max(500).optional(),
  unit: label.default(""),
});
export const modelSchema = z.object({
  attachments: z
    .array(
      z.object({ id: ref.min(1), name: label.min(1), sha: z.string().regex(/^[0-9a-f]{64}$/) }),
    )
    .max(100)
    .optional(),
  measures: z.array(metric).max(100).optional(),
  paths: z
    .array(
      z.object({
        id: ident,
        label,
        first: ident,
        second: ident,
        reverseFirst: z.boolean(),
        reverseSecond: z.boolean(),
      }),
    )
    .max(50)
    .optional(),
  concepts: z.array(concept).max(100),
  relations: z.array(relation).max(250),
});
export type Model = z.infer<typeof modelSchema>;
export type Metric = z.infer<typeof metric>;
export type Filter = z.infer<typeof condition>;
export function satisfies(row: Row, filter: Filter) {
  const value = row.values[filter.field];
  if (empty(value)) return false;
  if (filter.op === "gt" || filter.op === "lt")
    return (
      typeof value === "number" &&
      (filter.op === "gt" ? value > Number(filter.value) : value < Number(filter.value))
    );
  return (normalize(String(value)) === normalize(filter.value)) === (filter.op === "eq");
}
export function metricRows(def: Metric, rows: Row[]) {
  return [
    ...new Map(
      rows
        .filter(
          (r) =>
            r.concept === def.concept &&
            (!def.currencyField || !def.currency || r.values[def.currencyField] === def.currency) &&
            def.filters?.every((f) => satisfies(r, f)) !== false,
        )
        .map((r) => [r.id, r]),
    ).values(),
  ];
}
export type Concept = Model["concepts"][number];
export type Prop = Concept["props"][number];
export type Relation = Model["relations"][number];
export type BindingField = {
  id: string;
  slug: string;
  type: string;
  name: string;
  target?: string;
  multiple?: boolean;
  choices?: string[];
};
export type Source = {
  id: string;
  name: string;
  slug: string;
  nodeId: string;
  fields: BindingField[];
};
export type Row = {
  id: string;
  head: string;
  cr?: string | null;
  concept: string;
  values: Record<string, unknown>;
};
export type Issue = { at: string; code: string; message: string };
export const empty = (v: unknown) =>
  v == null || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length);
export const propsOf = (m: Model, c: Concept) => [
  ...(m.concepts.find((a) => a.id === c.parent)?.props ?? []),
  ...c.props,
];
export const normalize = (v: string) => v.normalize("NFKC").trim().toLowerCase();
export const idsOf = (v: unknown) => (empty(v) ? [] : (Array.isArray(v) ? v : [v]).map(String));
export const uid = (prefix: string) =>
  prefix + crypto.randomUUID().replaceAll("-", "").slice(0, 12);
export function initialValue(p: Prop) {
  if (!p.initial) return undefined;
  if (p.kind === "number") return Number(p.initial);
  if (p.kind === "checkbox") return p.initial === "true";
  return p.initial;
}
export function valid(p: Prop, v: unknown) {
  if (empty(v)) return !(p.required || p.key);
  switch (p.kind) {
    case "number":
      return typeof v === "number" && Number.isFinite(v);
    case "checkbox":
      return typeof v === "boolean";
    case "date":
      return (
        typeof v === "string" &&
        /^\d{4}-\d{2}-\d{2}$/.test(v) &&
        Number.isFinite(Date.parse(v)) &&
        new Date(v).toISOString().slice(0, 10) === v
      );
    case "select":
      return typeof v === "string" && p.choices.includes(v);
    default:
      return typeof v === "string";
  }
}
function duplicate(values: string[]) {
  return new Set(values).size !== values.length;
}
export function validate(m: Model): Issue[] {
  const errors: Issue[] = [];
  const report = (at: string, code: string, message: string) => errors.push({ at, code, message });
  if (!m.concepts.length) report("", "EMPTY", "请先添加业务对象");
  if (duplicate((m.attachments ?? []).map((a) => a.id)))
    report("attachments", "ASSET_DUPLICATE", "同一份附件不能重复引用");
  const ids = new Set<string>(),
    names = new Set<string>();
  for (const el of [
    ...m.concepts,
    ...m.concepts.flatMap((c) => c.props),
    ...m.relations,
    ...(m.measures ?? []),
    ...(m.paths ?? []),
  ]) {
    if (ids.has(el.id)) report(el.id, "DUPLICATE_ID", "标识重复 " + el.id);
    ids.add(el.id);
    if (!el.label.trim()) report(el.id, "EMPTY_LABEL", "名称不能为空");
  }
  for (const c of m.concepts) {
    const name = normalize(c.label);
    if (names.has(name)) report(c.id, "DUPLICATE_NAME", c.label + " 对象名称重复");
    names.add(name);
    if (c.abstract && (c.base || c.strict))
      report(c.id, "ABSTRACT_BINDING", "抽象类型不能绑定实例表");
    if (c.parent) {
      const parent = m.concepts.find((x) => x.id === c.parent);
      if (!parent?.abstract || c.abstract || parent.parent) {
        const path = [c.label];
        const seen = new Set([c.id]);
        let next = parent;
        while (next) {
          path.push(next.label);
          if (seen.has(next.id)) break;
          seen.add(next.id);
          next = m.concepts.find((x) => x.id === next?.parent);
        }
        report(c.id, "INVALID_PARENT", path.join(" → ") + " 只能继承一层抽象对象，禁止循环继承");
      }
    }
    const props = propsOf(m, c);
    if (!c.abstract && !props.some((p) => p.key))
      report(c.id, "MISSING_KEY", c.label + " 需要至少一个业务键");
    if (
      duplicate(
        [...props, ...m.relations.filter((r) => r.from === c.id)].map((p) => normalize(p.label)),
      )
    )
      report(c.id, "DUPLICATE_PROPERTY", c.label + " 属性或关系重名");
    for (const p of props) {
      if (
        p.kind === "select" &&
        (!p.choices.length || duplicate(p.choices.map(normalize)) || p.choices.some(empty))
      )
        report(c.id, "ENUM", p.label + " 枚举选项为空或重复");
      if (
        p.initial &&
        (!valid(p, initialValue(p)) ||
          (p.kind === "checkbox" && !["true", "false"].includes(p.initial)))
      )
        report(c.id, "DEFAULT", p.label + " 默认值类型错误");
    }
  }
  for (const r of m.relations) {
    if (![r.from, r.to].every((id) => m.concepts.some((c) => c.id === id && !c.abstract)))
      report(r.id, "ENDPOINT", r.label + " 必须连接两个具体对象");
    if (!r.inverse.trim() || (r.many && r.oneToOne))
      report(r.id, "CARDINALITY", r.label + " 反向名称或数量限制无效");
  }
  for (const path of m.paths ?? []) {
    const a = m.relations.find((r) => r.id === path.first),
      b = m.relations.find((r) => r.id === path.second);
    if (
      !a ||
      !b ||
      (path.reverseFirst ? a.from : a.to) !== (path.reverseSecond ? b.to : b.from) ||
      a.id === b.id ||
      /责任|因果|导致|归责/.test(path.label)
    )
      report(path.id, "PATH_DEPENDENCY", "两跳规则需连接两条不同的关系，且不能推断因果或责任");
  }
  for (const def of m.measures ?? []) {
    const c = m.concepts.find((x) => x.id === def.concept && !x.abstract);
    const p = c && propsOf(m, c).find((x) => x.id === def.field);
    const fields = c ? propsOf(m, c) : [];
    const currency = fields.find((f) => f.id === def.currencyField);
    const invalid = [...(def.filters ?? []), ...(def.numerator ? [def.numerator] : [])].some(
      (f) => {
        const attr = fields.find((a) => a.id === f.field);
        return (
          !attr ||
          ((f.op === "gt" || f.op === "lt") && attr.kind !== "number") ||
          !valid(
            attr,
            attr.kind === "number"
              ? Number(f.value)
              : attr.kind === "checkbox" && ["true", "false"].includes(f.value)
                ? f.value === "true"
                : f.value,
          )
        );
      },
    );
    if (
      !c ||
      !p ||
      (!["count", "ratio"].includes(def.fn) && p.kind !== "number") ||
      invalid ||
      (def.fn === "ratio" && !def.numerator) ||
      (def.fn !== "ratio" && def.numerator) ||
      (def.timeField &&
        !fields.some((f) => f.id === def.timeField && ["date", "text"].includes(f.kind))) ||
      (def.currencyField && (!currency || !["text", "select"].includes(currency.kind))) ||
      (def.currency && (!currency || !valid(currency, def.currency))) ||
      (def.scale && ["ratio", "count"].includes(def.fn))
    )
      report(
        def.id,
        "METRIC_DEPENDENCY",
        def.label + " 引用了不存在的对象、属性或非数值字段，请修订指标",
      );
  }
  return errors;
}
export function checkRows(m: Model, rows: Row[], focus?:ReadonlySet<string>): Issue[] {
  const errors: Issue[] = [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const c of m.concepts.filter((x) => !x.abstract)) {
    const props = propsOf(m, c);
    const keys = props.filter((p) => p.key);
    const seen = new Set<string>(),
      incoming = new Set<string>();
    const map = (v: unknown) => (typeof v === "string" ? normalize(v) : v);
    for (const row of rows.filter((x) => x.concept === c.id && (!focus||focus.has(x.id)))) {
      const err = (code: string, detail: string) =>
        errors.push({ at: c.id, code, message: c.label + " · " + row.id + " · " + detail });
      for (const p of props) {
        const v = row.values[p.id];
        if (!valid(p, v)) err("VALUE", p.label + " 为空或类型错误");
        if (p.unique && !empty(v)) {
          const tag = JSON.stringify([p.id, map(v)]);
          if (seen.has(tag)) err("UNIQUE", p.label + " 值重复");
          seen.add(tag);
        }
      }
      const key = JSON.stringify(["", ...keys.map((p) => map(row.values[p.id]))]);
      if (seen.has(key)) err("DUPLICATE_KEY", "业务键重复 " + key.slice(0, 100));
      seen.add(key);
      for (const r of m.relations.filter((r) => r.from === c.id)) {
        const targets = idsOf(row.values[r.id]);
        if (targets.length < r.min || (!r.many && targets.length > 1) || duplicate(targets))
          err("CARDINALITY", r.label + " 数量不符合约束");
        for (const target of targets) {
          const t = r.id + ":" + target;
          if (byId.get(target)?.concept !== r.to) err("ORPHAN", r.label + " 找不到关联对象");
          if (!r.self && target === row.id) err("SELF", r.label + " 不允许指向自身");
          if (r.oneToOne && incoming.has(t)) err("CARDINALITY", r.label + " 需要一对一");
          incoming.add(t);
        }
      }
    }
  }
  return errors;
}
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v && typeof v === "object")
    return (
      "{" +
      Object.entries(v)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, x]) => JSON.stringify(k) + ":" + canonical(x))
        .join(",") +
      "}"
    );
  return JSON.stringify(v);
}
/** Display order of types, relations and non-key properties is presentation only.
 * Composite key order stays significant, as do enumerated choice positions. */
export function semantics(m: Model) {
  const sort = <T extends { id: string }>(items: T[]) =>
    [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return canonical({
    ...(m.attachments?.length ? { attachments: sort(m.attachments) } : {}),
    measures: sort(m.measures ?? []),
    ...(m.paths?.length ? { paths: sort(m.paths) } : {}),
    concepts: sort(m.concepts).map((c) => ({
      ...c,
      props: sort(c.props),
      keys: propsOf(m, c)
        .filter((p) => p.key)
        .map((p) => p.id),
    })),
    relations: sort(m.relations),
  });
}
export function changes(before: Model, after: Model) {
  const flatten = (m: Model) =>
    new Map(
      [
        ...m.concepts.flatMap(({ props, ...c }) => [
          {
            ...c,
            keys: propsOf(m, { ...c, props })
              .filter((p) => p.key)
              .map((p) => p.id),
          },
          ...props.map((p) => ({ ...p, owner: c.id })),
        ]),
        ...m.relations,
        ...(m.measures ?? []),
        ...(m.paths ?? []),
        ...(m.attachments ?? []).map((a) => ({
          id: "file/" + a.id,
          label: "附件 · " + a.name,
          sha: a.sha,
        })),
      ].map((x) => [x.id, x]),
    );
  const a = flatten(before),
    b = flatten(after);
  return Array.from(new Set([...a.keys(), ...b.keys()])).flatMap((id) => {
    const prev = a.get(id),
      next = b.get(id);
    if (canonical(prev) === canonical(next)) return [];
    const breaking =
      prev &&
      next &&
      (("kind" in prev &&
        "kind" in next &&
        (prev.kind !== next.kind ||
          prev.unit !== next.unit ||
          prev.key !== next.key ||
          (!prev.required && next.required) ||
          (!prev.unique && next.unique) ||
          prev.choices.some((v) => !next.choices.includes(v)))) ||
        ("from" in prev &&
          "from" in next &&
          (prev.from !== next.from ||
            prev.to !== next.to ||
            next.min > prev.min ||
            (!next.many && prev.many) ||
            (!prev.oneToOne && next.oneToOne))) ||
        ("base" in prev &&
          "base" in next &&
          ((prev.base !== next.base && !!prev.base) ||
            canonical(prev.keys) !== canonical(next.keys) ||
            Object.entries(prev.mapping).some(([k, v]) => v && v !== next.mapping[k]))));
    const impact =
      !next || breaking
        ? "破坏"
        : !prev
          ? a.size &&
            (("required" in next && a.has(next.owner) && (next.required || next.key)) ||
              ("min" in next && a.has(next.from) && next.min))
            ? "破坏"
            : "扩展"
          : canonical({ ...prev, label: "", description: "", aliases: "", inverse: "" }) ===
              canonical({ ...next, label: "", description: "", aliases: "", inverse: "" })
            ? "兼容"
            : "需复核";
    const focus = next ?? prev;
    const owner = focus && ("owner" in focus ? focus.owner : "from" in focus ? focus.from : id);
    const affected = [...before.relations, ...after.relations]
      .filter((r) => r.from === owner || r.to === owner)
      .map((r) => r.label);
    const metrics = [...(before.measures ?? []), ...(after.measures ?? [])]
      .filter((x) =>
        [
          x.field,
          x.concept,
          x.timeField,
          x.currencyField,
          x.numerator?.field,
          ...(x.filters ?? []).map((f) => f.field),
        ].includes(id),
      )
      .map((x) => x.label);
    return [
      {
        id,
        label: focus?.label,
        impact,
        prev,
        next,
        owner,
        affected: [...new Set([...affected, ...metrics])],
      },
    ];
  });
}
/** All aggregation is over the selected object's own grain. A relation never multiplies a value. */
export function measure(def: NonNullable<Model["measures"]>[number], rows: Row[]) {
  const grain = metricRows(def, rows);
  if (
    def.currencyField &&
    (grain.some((r) => empty(r.values[def.currencyField!])) ||
      new Set(grain.map((r) => r.values[def.currencyField!])).size > 1)
  )
    return null;
  if (def.fn === "ratio")
    return grain.length && def.numerator
      ? grain.filter((r) => satisfies(r, def.numerator!)).length / grain.length
      : null;
  const values = grain.map((r) => r.values[def.field]).filter((v) => !empty(v));
  if (def.fn === "count") return values.length;
  if (!values.length || values.some((v) => typeof v !== "number" || !Number.isFinite(v)))
    return null;
  if (def.scale && values.some((v) => !Number.isSafeInteger(v))) return null;
  const sum = values.reduce<number>((acc, v) => acc + Number(v), 0);
  if (!Number.isFinite(sum) || (def.scale && !Number.isSafeInteger(sum))) return null;
  return (def.fn === "avg" ? sum / values.length : sum) / 10 ** (def.scale ?? 0);
}
export function traverse(m: Model, rows: Row[], root: string, depth = 1) {
  const allowed = new Map(rows.map((r) => [r.id, r.concept]));
  if (!allowed.has(root)) return { steps: [], truncated: false };
  const edges = new Map<string, { id: string; via: string }[]>();
  const append = (from: string, id: string, via: string) => {
    const links = edges.get(from) ?? [];
    links.push({ id, via });
    edges.set(from, links);
  };
  for (const r of m.relations)
    for (const row of rows.filter((x) => x.concept === r.from))
      for (const target of idsOf(row.values[r.id]))
        if (allowed.get(target) === r.to) {
          append(row.id, target, r.label);
          append(target, row.id, r.inverse);
        }
  const steps: { id: string; via: string; level: number; from: string }[] = [];
  const visited = new Set([root]);
  let frontier = [root];
  let examined = 0;
  for (let level = 1; level <= Math.min(3, depth); level++) {
    const next: string[] = [];
    for (const from of frontier)
      for (const { id, via } of edges.get(from) ?? []) {
        if (++examined > 500) return { steps, truncated: true };
        if (!id || visited.has(id)) continue;
        if (visited.size >= 200) return { steps, truncated: true };
        visited.add(id);
        next.push(id);
        steps.push({ id, via, from, level });
      }
    frontier = next;
  }
  return { steps, truncated: false };
}
