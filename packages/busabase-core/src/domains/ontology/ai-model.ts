import { z } from "zod";
import { baseConcept, baseProp, edge, hashId, type Proposal } from "./discovery";
import { modelSchema, normalize, validate, type Model } from "./model";

const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  // biome-ignore lint/suspicious/noControlCharactersInRegex: Ollama's grammar requires an explicit range to exclude ASCII controls.
  .regex(/^[^\u0000-\u001f<>]+$/);
export const suggestion = z.strictObject({
  entities: z
    .array(
      z.strictObject({
        name,
        key: name,
        keys: z.array(name).min(1).max(8).optional(),
        aliases: z.array(name).max(8).optional(),
        description: z.string().trim().max(300),
        attributes: z
          .array(
            z.strictObject({
              name,
              type: z.enum(["text", "number", "date", "checkbox"]),
              required: z.boolean(),
            }),
          )
          .max(20)
          .default([]),
      }),
    )
    .min(1)
    .max(12),
  relations: z
    .array(
      z.strictObject({
        from: name,
        name,
        to: name,
        inverse: name,
        many: z.boolean(),
        oneToOne: z.boolean().optional(),
        required: z.boolean().optional(),
      }),
    )
    .max(24),
  metrics: z
    .array(z.strictObject({ owner: name, name, field: name, fn: z.enum(["count", "sum", "avg"]) }))
    .max(12),
});

export function generationSchema(catalog?: Model) {
  if (!catalog)
    return z.toJSONSchema(
      suggestion.extend({
        entities: z
          .array(suggestion.shape.entities.element.omit({ keys: true, aliases: true }))
          .min(1)
          .max(12),
        relations: z
          .array(suggestion.shape.relations.element.omit({ oneToOne: true, required: true }))
          .max(24),
      }),
    );
  const fields = catalog.concepts.flatMap((c) => c.props);
  if (!fields.length) throw Error("AI_SCOPE");
  const owners = z.enum(catalog.concepts.map((c) => c.label));
  const names = z.enum([...new Set(fields.map((f) => f.label))]);
  const fn = fields.some((f) => f.kind === "number")
    ? z.enum(["count", "sum", "avg"])
    : z.enum(["count"]);
  return z.toJSONSchema(
    z.strictObject({
      entities: z
        .array(z.strictObject({ name: owners, key: names, description: z.string().max(300) }))
        .min(1)
        .max(catalog.concepts.length),
      relations: z
        .array(z.strictObject({ from: owners, name, to: owners, inverse: name, many: z.boolean() }))
        .max(24),
      metrics: z.array(z.strictObject({ owner: owners, name, field: names, fn })).max(12),
    }),
  );
}

// When a user enumerates a closed set, do not promote a field or verb to a new type.
export function constrainRequest(raw: unknown, goal: string) {
  const result = suggestion.parse(raw);
  const declared = goal.match(
    /(?:建立|定义|创建|只需|仅有)([^，。；\n]{2,100}?)(?:[一二两三四五六七八九十\d]+个|[一二两三四五六七八九十\d]+类)对象/u,
  )?.[1];
  const warnings: string[] = [];
  if (declared) {
    const names = declared
      .split(/[、与和及,]/u)
      .map(normalize)
      .filter(Boolean);
    if (names.length && names.every((n) => result.entities.some((e) => normalize(e.name) === n))) {
      for (const e of result.entities)
        if (!names.includes(normalize(e.name))) warnings.push("按需求排除额外类型 " + e.name);
      result.entities = result.entities.filter((e) => names.includes(normalize(e.name)));
      result.relations = result.relations.filter(
        (r) => names.includes(normalize(r.from)) && names.includes(normalize(r.to)),
      );
      result.metrics = result.metrics.filter((d) => names.includes(normalize(d.owner)));
    }
  }
  if (
    !/指标|总额|平均|计数|求和|统计|总数/.test(goal) ||
    /无需[^。；\n]{0,12}指标|不(?:需要|生成)指标/.test(goal)
  )
    result.metrics = [];
  if (/(?:无需|不要|不需要|禁止)(?:添加|生成)?(?:额外|其他|更多)(?:属性|字段)/u.test(goal)) {
    for (const c of result.entities) {
      const keys = (c.keys ?? c.key.split(/[、,，+]/)).map(normalize);
      c.attributes = c.attributes.filter((a) => {
        if (keys.includes(normalize(a.name)) || normalize(goal).includes(normalize(a.name)))
          return true;
        warnings.push(`按需求排除未指定属性 ${c.name} · ${a.name}`);
        return false;
      });
    }
  }
  const stated = goal.match(
    /关系名(?:称)?(?:为|是)?([^，。；、\s]{1,30})[，,]\s*反向名(?:称)?(?:为|是)?([^，。；、\s]{1,30})/u,
  );
  if (stated && result.relations.some((r) => r.name === stated[1])) {
    const forward = result.relations.find((r) => r.name === stated[1]);
    if (forward) {
      forward.inverse = stated[2];
      result.relations = result.relations.filter(
        (r) =>
          r === forward ||
          !(r.name === stated[2] && r.from === forward.to && r.to === forward.from),
      );
    }
  }
  for (const r of result.relations) {
    const clause = goal
      .split(/[，。；\n]/)
      .find(
        (s) =>
          s.includes(r.from) &&
          s.includes(r.to) &&
          s.indexOf(r.from) < s.indexOf(r.to) &&
          s.includes(r.name),
      );
    if (!clause) continue;
    const tail = clause.slice(clause.indexOf(r.name) + r.name.length);
    if (/多个|多条|若干/.test(tail)) r.many = true;
    else if (/一个|单个|一条/.test(tail)) r.many = false;
  }
  return { raw: result, warnings };
}
// The model can only refer to business names. IDs, physical bindings and constraints
// on existing tables come from the trusted catalog, never from generated JSON.
export function compileSuggestion(raw: unknown, catalog?: Proposal): Proposal {
  const plan = suggestion.parse(raw);
  const result: Proposal = catalog
    ? structuredClone(catalog)
    : {
        model: { concepts: [], relations: [] },
        loss: [],
        links: [],
        profiles: [],
        format: "AI",
      };
  const m: Model = result.model;
  const entity = (label: string) => m.concepts.find((c) => normalize(c.label) === normalize(label));
  const id = (...values: string[]) => hashId("ai-v1", ...values.map(normalize));
  const seen = new Set<string>();
  let contributions = 0;
  for (const e of plan.entities) {
    if (seen.has(normalize(e.name))) throw Error("AI_INVALID");
    seen.add(normalize(e.name));
    const names =
      e.keys ??
      e.key
        .split(/[+、，,]/)
        .map((s) => s.trim())
        .filter(Boolean);
    if (!names.length || names.length > 8 || new Set(names.map(normalize)).size !== names.length)
      throw Error("AI_INVALID");
    const alias = (e.aliases ?? []).filter((a) => normalize(a) !== normalize(e.name)).join("、");
    if (catalog) {
      const c = entity(e.name);
      if (!c) throw Error("AI_SCOPE");
      if (alias) c.aliases = alias;
      if (e.description) {
        c.description = e.description;
        contributions++;
      }
      const keys = names.map((n) => c.props.find((x) => normalize(x.label) === normalize(n)));
      if (!c.props.some((x) => x.key) && keys.every(Boolean)) {
        for (const p of keys) if (p) p.key = p.required = true;
        contributions++;
        result.loss.push(`${c.label} · ${names.join("+")} 为 AI 建议业务键，发布前需校验唯一性`);
      } else if (!keys.every((p) => p?.key))
        result.loss.push(`${c.label} · 未采纳与目录不一致的业务键建议`);
      if (e.attributes.some((a) => !c.props.some((p) => normalize(p.label) === normalize(a.name))))
        throw Error("AI_SCOPE");
    } else {
      const c = baseConcept(id("entity", e.name), e.name);
      c.aliases = alias;
      c.description = e.description;
      const keyNames = new Set(names.map(normalize));
      const fields = [
        ...names.map(
          (n) =>
            e.attributes.find((a) => normalize(a.name) === normalize(n)) ?? {
              name: n,
              type: "text" as const,
              required: true,
            },
        ),
        ...e.attributes.filter((a) => !keyNames.has(normalize(a.name))),
      ];
      c.props = fields.map((a) => {
        const p = baseProp(
          id("field", e.name, a.name),
          a.name,
          a.type,
          keyNames.has(normalize(a.name)),
        );
        p.required = p.key || a.required;
        return p;
      });
      m.concepts.push(c);
      contributions++;
    }
  }
  for (const r of plan.relations) {
    const from = entity(r.from),
      to = entity(r.to);
    if (!from || !to) throw Error("AI_SCOPE");
    const existing = m.relations.find(
      (x) => x.from === from.id && x.to === to.id && normalize(x.label) === normalize(r.name),
    );
    if (existing) continue;
    const link = edge(id("link", r.from, r.name, r.to), from.id, to.id, r.name, r.inverse);
    link.many = r.many;
    link.oneToOne = !!r.oneToOne;
    link.min = r.required ? 1 : 0;
    m.relations.push(link);
    if (catalog) result.loss.push(`${r.name} · AI 推测的关系，未绑定实际关系列，请人工核对`);
    contributions++;
  }
  for (const d of plan.metrics) {
    const c = entity(d.owner);
    const p = c?.props.find((x) => normalize(x.label) === normalize(d.field));
    if (!c || !p) throw Error("AI_SCOPE");
    if (d.fn !== "count" && p.kind !== "number") {
      result.loss.push(`${d.name} · ${p.label} 不是数值列，已排除该指标，请核对统计口径`);
      continue;
    }
    m.measures ??= [];
    const metrics = m.measures;
    if (metrics.some((x) => normalize(x.label) === normalize(d.name))) throw Error("AI_INVALID");
    metrics.push({
      id: id("metric", d.owner, d.name),
      label: d.name,
      concept: c.id,
      field: p.id,
      fn: d.fn,
      unit: "",
    });
    contributions++;
  }
  result.model = modelSchema.parse(m);
  if (!contributions || validate(result.model).some((i) => i.code !== "MISSING_KEY"))
    throw Error("AI_INVALID");
  result.format = "AI 建模建议";
  return result;
}
