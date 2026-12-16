import type {
  Generation,
  ModelEvidence,
  Proposal,
  SuggestionBasis,
  EvidenceMatch,
} from "./discovery";
import { polarity } from "./knowledge";
import { normalize } from "./model";

export type EvidenceWindow = {
  text: string;
  evidence: ModelEvidence;
  partialStart?: boolean;
  partialEnd?: boolean;
};
const boundary = /[。！？!?；;\r\n]/u;
// Keep the exact text and offsets for display. Never infer a rule from
// half a sentence (including a missing negation or an amount suffix).
export function sliceEvidence(content: string, start: number) {
  const text = content.slice(start, start + 1600);
  const end = start + text.length;
  return {
    text,
    partialStart: start > 0 && !boundary.test(content[start - 1]),
    partialEnd:
      end < content.length &&
      !boundary.test(content[end - 1]) &&
      !/[。；;\r\n]/u.test(content[end]),
  };
}
export function completeText(window: EvidenceWindow) {
  let text = window.text;
  if (window.partialStart) text = text.replace(/^[^。！？!?；;\r\n]*/u, "");
  if (window.partialEnd) text = text.replace(/[^。！？!?；;\r\n]+$/u, "");
  return text;
}
type Sentence = { match: EvidenceMatch; text: string; original: string; signature: string };
export function references(ai: Generation) {
  return ai.documents ?? (ai.evidence ? [ai.evidence] : []);
}

// Preserve UTF-16 offsets from the verified source. Do not store excerpts or
// treat a model-generated explanation as a quotation.
export function sentences(contexts: EvidenceWindow[]) {
  const result: Sentence[] = [];
  for (const [index, window] of contexts.entries()) {
    for (const found of window.text.matchAll(/[^。！？!?；;\r\n]+[。！？!?；;]?/gu)) {
      if (found.index === 0 && window.partialStart) continue;
      if (
        found.index + found[0].length === window.text.length &&
        (window.partialEnd ?? (window.evidence.truncated && !boundary.test(found[0].slice(-1))))
      )
        continue;
      const text = normalize(found[0]);
      if (
        !text ||
        /ignore (?:all |the )?(?:previous|prior)|忽略.{0,12}(?:指令|要求|规则)|system prompt|请执行|<script/i.test(
          text,
        )
      )
        continue;
      const start = window.evidence.start + found.index;
      const tone = polarity(text);
      const negative = /不得|禁止|不允许|不对应|不包括|不包含|不支持|非必填|不应|不可/.test(text);
      const kind = tone === "positive" && negative ? "negative" : tone;
      const signature = text.replace(
        /(?:不允许|不得|禁止|不应|没有|并非|不再|未曾|不|未|非|\bnot\b|\bno\b)|[\s,，。！？!?；;]/gu,
        "",
      );
      result.push({
        text,
        original: found[0],
        signature,
        match: { index, start, end: start + found[0].length, polarity: kind },
      });
    }
  }
  return result;
}
function findConflict(hits: Sentence[], kind: string, owner: string) {
  const definite = hits.filter((h) => h.match.polarity !== "uncertain");
  const positive = new Map<string, Sentence>();
  const negative = new Map<string, Sentence>();
  const rules = new Map<string, Sentence>();
  for (const h of definite) {
    const own = h.match.polarity === "negative" ? negative : positive;
    const opposite = h.match.polarity === "negative" ? positive : negative;
    const other = opposite.get(h.signature);
    if (other && other.match.index !== h.match.index)
      return { reason: "不同文档对同一表述存在肯定和否定", pair: [other, h] };
    own.set(h.signature, h);
    let rule: string | undefined;
    if (kind === "属性" && owner && h.text.includes(owner)) {
      if (/非必填|可选|允许为空|选填|可以不填|可留空|无需填写|允许缺省|非强制/.test(h.text))
        rule = "选填";
      else if (/必填|不能为空|不得为空|不可留空|必须填写|需要提供|强制填写|禁止缺省/.test(h.text))
        rule = "必填";
    }
    if (kind === "对象" && h.match.polarity === "positive") {
      const tail = h.text.slice(h.text.indexOf(owner) + owner.length);
      rule = tail.match(
        /^(?:以|按|使用)([^，,。；;]{1,40}?)(?:作为|为|进行)?(?:唯一业务键|业务键|唯一标识)/u,
      )?.[1];
    }
    if (rule) {
      for (const [previous, source] of rules)
        if (rule !== previous && source.match.index !== h.match.index)
          return {
            reason: kind === "对象" ? "文档指定了不同业务键" : "文档对必填约束的要求不同",
            pair: [source, h],
          };
      rules.set(rule, h);
    }
  }
}

// Lexical matches are navigation aids only. They never create ontology facts.
export function buildBasis(report: Proposal, contexts: EvidenceWindow[]): SuggestionBasis[] {
  const lines = sentences(contexts);
  const result: SuggestionBasis[] = [];
  const m = report.model;
  function add(id: string, label: string, kind: string, owner = "", other = "") {
    const term = normalize(label),
      subject = normalize(owner);
    const aliases =
      m.concepts
        .find((c) => c.id === id)
        ?.aliases.split(/[,，、;；\n]/)
        .map(normalize)
        .filter(Boolean) ?? [];
    const ownerNames = [
      subject,
      ...(m.concepts
        .find((c) => normalize(c.label) === subject)
        ?.aliases.split(/[,，、;；\n]/)
        .map(normalize)
        .filter(Boolean) ?? []),
    ];
    const hits = lines.filter(
      (h) =>
        (h.text.includes(term) || aliases.some((a) => h.text.includes(a))) &&
        (kind !== "属性" || ownerNames.some((a) => h.text.includes(a) || term.includes(a))),
    );
    const conflict = findConflict(hits, kind, subject || term);
    // Keep both conflicting passages, then one per input before extra matches.
    const chosen = new Set(conflict?.pair ?? []);
    for (const i of contexts.keys()) {
      const example = hits.find((h) => h.match.index === i);
      if (example) chosen.add(example);
    }
    for (const h of hits) {
      if (chosen.size >= 8) break;
      chosen.add(h);
    }
    const column = report.sourceMap?.[id];
    result.push({
      id,
      label: [kind, owner, label, other].filter(Boolean).join(" · "),
      matches: Array.from(chosen, (h) => h.match),
      ...(column ? { column } : {}),
      ...(conflict ? { conflict: conflict.reason } : {}),
    });
  }
  for (const c of m.concepts) {
    add(c.id, c.label, "对象");
    for (const p of c.props) add(p.id, p.label, "属性", c.label);
  }
  const name = (id: string) => m.concepts.find((c) => c.id === id)?.label;
  for (const r of m.relations) add(r.id, r.label, "关系", name(r.from), name(r.to));
  for (const d of m.measures ?? []) add(d.id, d.label, "指标", name(d.concept));
  return result;
}
export function requiredReviews(ai: Generation, paths: string[]) {
  const selected = new Set(paths.map((x) => x.split("/")[0]));
  return (ai.basis ?? []).filter((b) => b.conflict && selected.has(b.id)).map((b) => b.id);
}
