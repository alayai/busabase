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
    .array(z.strictObject({ from: name, name, to: name, inverse: name, many: z.boolean() }))
    .max(24),
  metrics: z
    .array(z.strictObject({ owner: name, name, field: name, fn: z.enum(["count", "sum", "avg"]) }))
    .max(12),
});

export function generationSchema(catalog?: Model) {
  if (!catalog) return z.toJSONSchema(suggestion);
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
    if (catalog) {
      const c = entity(e.name);
      if (!c) throw Error("AI_SCOPE");
      if (e.description) {
        c.description = e.description;
        contributions++;
      }
      const p = c.props.find((x) => normalize(x.label) === normalize(e.key));
      if (!c.props.some((x) => x.key) && p) {
        p.key = p.required = true;
        contributions++;
        result.loss.push(`${c.label} · ${p.label} 为 AI 建议业务键，发布前需校验唯一性`);
      } else if (!p?.key) result.loss.push(`${c.label} · 未采纳与目录不一致的业务键建议`);
      if (e.attributes.some((a) => !c.props.some((p) => normalize(p.label) === normalize(a.name))))
        throw Error("AI_SCOPE");
    } else {
      const c = baseConcept(id("entity", e.name), e.name);
      c.description = e.description;
      const fields = [...e.attributes];
      if (!fields.some((a) => normalize(a.name) === normalize(e.key)))
        fields.unshift({ name: e.key, type: "text", required: true });
      c.props = fields.map((a) => {
        const p = baseProp(
          id("field", e.name, a.name),
          a.name,
          a.type,
          normalize(a.name) === normalize(e.key),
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
