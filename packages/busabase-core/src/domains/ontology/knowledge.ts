import { z } from "zod";
import { type Model, normalize, propsOf, type Row } from "./model";

export const sourceInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("doc"), doc: z.string().min(1).max(100) }),
  z.object({
    kind: z.literal("weknora"),
    profile: z.string().min(1).max(60),
    kb: z.string().trim().min(1).max(128),
  }),
  z.object({
    kind: z.literal("postgres"),
    profile: z.string().min(1).max(60),
    schema: z.string().min(1).max(63),
  }),
  z.object({
    kind: z.literal("auto"),
    profile: z.string().min(1).max(60),
    database: z.string().trim().min(1).max(128),
  }),
]);
export type SourceConfig = z.infer<typeof sourceInput>;
export const templateSchema = z.object({
  predicates: z.array(z.string().max(80)).min(1).max(40),
  examples: z.string().max(1200).default(""),
  query: z.string().trim().max(512).default(""),
  documents: z.array(z.string().max(128)).max(8).default([]),
  terms: z.record(z.string().max(70), z.array(z.string().min(1).max(50)).max(12)).default({}),
});
export type Template = z.infer<typeof templateSchema>;
export type Evidence = {
  document: string;
  chunk: string;
  hash: string;
  start: number;
  end: number;
  offset?: number;
  revision: string;
  truncated: boolean;
  method: string;
  template: string;
};
export type Claim = {
  predicate: string;
  subject: string;
  object: string;
  polarity: "positive" | "negative" | "uncertain";
  left: string[];
  right: string[];
  issue: string;
};
export type Segment = {
  document: string;
  chunk: string;
  text: string;
  revision: string;
  offset?: number;
  truncated: boolean;
  method: string;
  hints?: { from: string; to: string; verb: string }[];
};
export type Suggestion = { claim: Claim; start: number; end: number };
export function polarity(text: string): Claim["polarity"] {
  if (
    /不涉及|没有|未发现|不存在|未发生|未关联|否认|不属于|不含|并非|无关|并无|未见|不再|\b(?:no|not|never|without)\b/i.test(
      text,
    )
  )
    return "negative";
  if (
    /可能|疑似|待确认|尚未|待核|不确定|推测|或许|预计|不能确认|\b(?:may|might|possibly|unknown)\b/i.test(
      text,
    )
  )
    return "uncertain";
  return "positive";
}
function contains(hay: string, needle: string) {
  if (!needle) return false;
  let i = hay.indexOf(needle);
  while (i >= 0) {
    const before = hay[i - 1] ?? "",
      after = hay[i + needle.length] ?? "";
    if (
      !(/[a-z0-9_]/i.test(needle[0]) && /[a-z0-9_]/i.test(before)) &&
      !(/[a-z0-9_]/i.test(needle.at(-1) ?? "") && /[a-z0-9_]/i.test(after))
    )
      return true;
    i = hay.indexOf(needle, i + 1);
  }
  return false;
}
export function identify(m: Model, rows: Row[], type: string, line: string) {
  const c = m.concepts.find((x) => x.id === type);
  if (!c) return [];
  const props = propsOf(m, c),
    keys = props.filter((p) => p.key);
  const text = normalize(line);
  const strong: string[] = [],
    weak: string[] = [];
  for (const r of rows) {
    if (r.concept !== type) continue;
    const matches = (p: (typeof props)[number]) =>
      contains(text, normalize(String(r.values[p.id] ?? "")));
    if (keys.length && keys.every(matches)) strong.push(r.id);
    else if (
      props.some(
        (p) => !p.key && p.kind === "text" && /名|称|name|title|别称/i.test(p.label) && matches(p),
      )
    )
      weak.push(r.id);
  }
  return (strong.length ? strong : weak).sort();
}
export function suggest(m: Model, rows: Row[], part: Segment, t: Template) {
  const output: Suggestion[] = [];
  const relations = m.relations.filter((r) => t.predicates.includes(r.id));
  const lines = part.text.matchAll(/[^。！？!?；;\r\n]+[。！？!?；;]?/gu);
  let examined = 0;
  for (const match of lines) {
    if (++examined > 250 || output.length >= 100) break;
    const line = match[0],
      text = normalize(line);
    if (
      !text ||
      /ignore (?:all |the )?(?:previous|prior)|忽略.{0,12}(?:指令|要求|规则)|system prompt|请执行|<script/i.test(
        text,
      )
    )
      continue;
    const cache = new Map<string, string[]>();
    const resolve = (type: string) => {
      if (!cache.has(type)) cache.set(type, identify(m, rows, type, line));
      return cache.get(type) ?? [];
    };
    for (const rel of relations) {
      const left = resolve(rel.from),
        right = resolve(rel.to);
      const terms = [rel.label, rel.inverse, ...(t.terms[rel.id] ?? [])]
        .map(normalize)
        .filter(Boolean);
      const hint = part.hints?.some(
        (h) =>
          terms.includes(normalize(h.verb)) &&
          contains(text, normalize(h.from)) &&
          contains(text, normalize(h.to)),
      );
      const explicit = !!hint || terms.some((word) => text.includes(word));
      if (
        (!left.length && !right.length) ||
        (!explicit && (!left.length || !right.length) && left.length <= 1 && right.length <= 1)
      )
        continue;
      const issue =
        !left.length || !right.length
          ? "缺少业务键"
          : left.length !== 1 || right.length !== 1
            ? "同名或多重匹配"
            : !rel.self && left[0] === right[0]
              ? "禁止自引用"
              : !explicit
                ? "同句共现，需确认关系"
                : "";
      output.push({
        start: match.index,
        end: match.index + line.length,
        claim: {
          predicate: rel.id,
          subject: left.length === 1 ? left[0] : "",
          object: right.length === 1 ? right[0] : "",
          polarity: polarity(line),
          left,
          right,
          issue,
        },
      });
      if (output.length === 100) break;
    }
  }
  return { output, truncated: examined > 250 || output.length >= 100 };
}
export function assertClaim(m: Model, rows: Row[], claim: Claim) {
  const rel = m.relations.find((r) => r.id === claim.predicate);
  if (
    !rel ||
    !rows.some((r) => r.id === claim.subject && r.concept === rel.from) ||
    !rows.some((r) => r.id === claim.object && r.concept === rel.to)
  )
    throw Error("ENDPOINT");
  if (!rel.self && claim.subject === claim.object) throw Error("SELF");
  if (!claim.left.includes(claim.subject) || !claim.right.includes(claim.object))
    throw Error("UNSUPPORTED");
  return rel;
}
export const triple = (c: Pick<Claim, "subject" | "predicate" | "object">) =>
  JSON.stringify([c.subject, c.predicate, c.object]);
