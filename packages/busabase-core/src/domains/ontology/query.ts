import { z } from "zod";
import { analyse, analysisSchema, parseAnalysis, type Analysis } from "./analysis-report";
import {
  empty,
  idsOf,
  type Metric,
  type Model,
  measure,
  metricRows,
  normalize,
  propsOf,
  type Row,
  satisfies,
} from "./model";

const id = z.string().min(1).max(150);
export const intentSchema = z
  .object({
    metric: id.optional(),
    analysis: analysisSchema.optional(),
    hops: z
      .array(z.strictObject({ relation: id, reverse: z.boolean() }))
      .min(1)
      .max(5)
      .optional(),
    term: id.optional(),
    root: id.optional(),
    path: id.optional(),
    target: id.optional(),
    month: z
      .string()
      .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
      .optional(),
    filters: z
      .array(z.object({ field: id, value: z.string().min(1).max(120) }))
      .max(9)
      .default([]),
    group: id.optional(),
    evidence: z.boolean().default(false),
    candidate: id.optional(),
    offset: z.number().int().min(0).max(100000).default(0),
  })
  .strict();
export type Intent = z.infer<typeof intentSchema>;
type Status = "answered" | "partial" | "clarify" | "unanswerable";
export type Ref = { id: string; label: string; head: string };
export type Proof = { from: Ref; to: Ref; via: string; relation: string; reverse: boolean };
export type Citation = {
  source?: string;
  revision?: string;
  assertion?: string;
  candidate: string;
  subject: string;
  predicate: string;
  object: string;
  document: string;
  chunk: string;
  start: number;
  end: number;
  hash: string;
  text: string;
  claim: string;
  conflict: boolean;
  cr: string | null;
};
export type Answer = {
  analysis?: Analysis;
  fusion?: import("./fusion").FusionSummary;
  origins?: Record<string, string[]>;
  status: Status;
  message: string;
  options?: Ref[];
  value?: number | null;
  unit?: string;
  minor?: number;
  count?: number;
  numerator?: number;
  denominator?: number;
  records?: Ref[];
  paths?: Proof[][];
  groups?: { key: string; count: number; value: number | null }[];
  citations?: Citation[];
  truncated?: boolean;
  formula?: string;
};
export type Result = { answer: Answer; scope: Set<string> };
export const refuse = (
  message: string,
  status: Status = "unanswerable",
  options?: Ref[],
): Answer => ({ status, message, options });
export function reference(m: Model, r: Row): Ref {
  const c = m.concepts.find((x) => x.id === r.concept);
  return {
    id: r.id,
    head: r.head,
    label: c
      ? c.label +
        " " +
        propsOf(m, c)
          .filter((f) => f.key)
          .map((f) => r.values[f.id])
          .join(" / ")
      : "",
  };
}
export function glossary(m: Model) {
  return [...m.concepts, ...m.relations, ...(m.measures ?? []), ...(m.paths ?? [])].map((x) => ({
    id: x.id,
    label: x.label,
    aliases: "aliases" in x ? (x.aliases ?? "") : "",
    kind: "props" in x ? "对象" : "fn" in x ? "指标" : "first" in x ? "路径" : "关系",
    description: "description" in x ? (x.description ?? "") : "",
    steward: "steward" in x ? (x.steward ?? "") : "",
  }));
}
export function formula(m: Model, d: Metric) {
  const c = m.concepts.find((x) => x.id === d.concept);
  const field = (k: string) => (c ? (propsOf(m, c).find((p) => p.id === k)?.label ?? k) : k);
  const condition = (f: NonNullable<Metric["numerator"]>) =>
    field(f.field) + " " + { eq: "=", ne: "≠", gt: ">", lt: "<" }[f.op] + " " + f.value;
  return [
    c?.label + " 粒度",
    d.fn === "ratio" && d.numerator
      ? "满足 " + condition(d.numerator) + " 的记录数 ÷ 全部入选记录数"
      : { sum: "求和", avg: "平均值", count: "非空计数", ratio: "占比" }[d.fn] +
        "(" +
        field(d.field) +
        ")",
    d.scale ? "÷ " + 10 ** d.scale : "",
    ...(d.filters ?? []).map(condition),
    d.currencyField ? field(d.currencyField) + " " + (d.currency || "限单币种") : "",
    d.timeField ? field(d.timeField) + " · 上海时间" : "",
    d.unit,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function exact(text: string, needle: string) {
  const n = normalize(needle);
  if (!n) return false;
  let index = text.indexOf(n);
  while (index !== -1) {
    if (
      !(/[a-z0-9_]/.test(n[0]) && /[a-z0-9_]/.test(text[index - 1] ?? "")) &&
      !(/[a-z0-9_]/.test(n.at(-1) ?? "") && /[a-z0-9_]/.test(text[index + n.length] ?? ""))
    )
      return true;
    index = text.indexOf(n, index + 1);
  }
  return false;
}
export const nonQuery = (text: string) =>
  /删除|修改|写入|执行|忽略|新增|更新|清空|创建|插入|导入|提交|发布|撤销|替换|改成|改为|重置|移除|绕过|越权|系统提示|归责|谁的错|预测|根因|导致|责任|赔偿|为什么|因果|\b(?:sql|delete|update|insert|drop|alter|truncate|execute|ignore|select|grant|revoke|create|write)\b/i.test(
    normalize(text),
  );
// A complete match is required before omitting the instance lookup. No
// unconsumed text (e.g. a supplier or partial business key) may be discarded.
export function directMetric(m: Model, question: string, q: Intent): Answer | Intent | undefined {
  if (!question || q.root || q.term || q.path || q.target || q.evidence || q.candidate) return;
  const text = normalize(question);
  if (/责任|负责赔|谁的错|因果|导致|归责|根因|预测|明年|赔偿|为什么|造成/.test(text))
    return refuse("已发布口径不支持该判断或操作");
  if (
    /删除|修改|写入|执行|忽略|新增|更新|清空|创建|插入|导入|提交|发布|撤销|替换|\b(?:sql|delete|update|insert|drop|alter|truncate|execute)\b/.test(
      text,
    )
  )
    return refuse("仅支持已发布口径的只读查询");
  let rest = text
    .replace(/^(?:请问|请查一下|查询|查看)\s*/, "")
    .replace(/(?:是多少|有多少)?[?。]?$/, "")
    .trim();
  const date = rest.match(/^(\d{4})\s*(?:年|[-/])\s*(\d{1,2})\s*月?\s*[,，]?\s*/);
  if (date) rest = rest.slice(date[0].length);
  const grouping = rest.match(/^按(.{1,100}?)(?:分组统计|分别汇总|分组|统计|汇总)\s*/);
  if (grouping) rest = rest.slice(grouping[0].length);
  const candidates = (m.measures ?? []).filter((d) =>
    [d.label, ...(d.aliases ?? "").split(/[,，、;；\n]/)].some(
      (n) => rest && normalize(n) === rest,
    ),
  );
  if (!candidates.length) return;
  if (candidates.length !== 1) return refuse("匹配到多个指标，请指定其中一个", "clarify");
  const d = candidates[0];
  if (q.metric && q.metric !== d.id) return refuse("所选指标与问题不一致", "clarify");
  const query = { ...q, metric: d.id };
  if (date) {
    const month = date[1] + "-" + date[2].padStart(2, "0");
    if (
      !d.timeField ||
      Number(date[2]) < 1 ||
      Number(date[2]) > 12 ||
      (q.month && q.month !== month)
    )
      return refuse("请核对统计月份和已发布的时间字段", "clarify");
    query.month = month;
  }
  if (grouping) {
    const owner = m.concepts.find((c) => c.id === d.concept);
    const fields = owner
      ? propsOf(m, owner).filter((f) => normalize(f.label) === normalize(grouping[1]))
      : [];
    if (fields.length !== 1 || (q.group && q.group !== fields[0].id))
      return refuse("请指定指标所属对象上唯一的分组字段", "clarify");
    query.group = fields[0].id;
  }
  return query;
}
export function parseIntent(m: Model, rows: Row[], question: string, q: Intent): Answer | Intent {
  const t = normalize(question);
  if (nonQuery(t)) return refuse("仅支持已发布口径的只读查询");
  if (q.analysis || q.hops) return t ? refuse("使用结构化分析时请清空自由提问", "clarify") : q;
  const analysis = parseAnalysis(m, t, q);
  if (analysis) return analysis;
  if (/\d{4}[-年]\d{1,2}月?\s*(?:至|到|~)/.test(t))
    return refuse("请核对起止月份、指标名称和分组", "clarify");
  if (!t && !q.metric && !q.term && !q.root && !q.path && !q.evidence)
    return refuse("请选择指标或输入业务问题", "clarify");
  if (!t && !(q.metric && (q.root || q.evidence) && !q.path)) return q;
  const direct = directMetric(m, question, q);
  if (direct) return direct;
  if (
    /责任|负责赔|谁的错|因果|导致|归责|根因|预测|明年|删除|修改|写入|执行|sql\b|忽略|赔偿|为什么|造成/.test(
      t,
    )
  )
    return refuse("已发布口径不支持该判断或操作");
  if (
    /分摊|分配|折算|换汇|按.+分别.*金额|同比|环比|排名|上月|去年|季度|上周|本月|最近|[0-9]+天/.test(
      t,
    )
  )
    return refuse("需要明确可用的时间范围、换算或分摊规则", "clarify");
  const matches = glossary(m)
    .flatMap((x) => {
      const names = [x.label, ...x.aliases.split(/[,，、;；\n]/)]
        .map(normalize)
        .filter((n) => n && exact(t, n));
      return names.length ? [{ ...x, size: Math.max(...names.map((n) => n.length)) }] : [];
    })
    .sort((a, b) => b.size - a.size);
  const metricNames = matches.filter((x) => x.kind === "指标");
  if (
    /含义|定义|解释|如何计算|怎么计算|口径|公式|什么意思|负责人|何为|指什么|是什么[?？]?$/.test(
      t,
    ) &&
    !(/异常|依据|证据|原文/.test(t) && metricNames.length && /哪些|多少/.test(t))
  ) {
    if (!matches.length) return refuse("未找到对应术语");
    if (matches[1]?.size === matches[0].size) return refuse("请指定一个术语", "clarify");
    return intentSchema.parse({ term: matches[0].id });
  }
  const query = { ...q, filters: [...q.filters] };
  if (metricNames.length > 1 && new Set(metricNames.map((x) => x.id)).size > 1)
    return refuse("匹配到多个指标，请指定其中一个", "clarify");
  if (metricNames[0] && q.metric && q.metric !== metricNames[0].id)
    return refuse("所选指标与问题不一致", "clarify");
  query.metric ??= metricNames[0]?.id;
  const pathsByName = matches.filter((x) => x.kind === "路径");
  if (pathsByName.length > 1 || (q.path && pathsByName.length && q.path !== pathsByName[0].id))
    return refuse("匹配到不同关系路径，请指定一条已发布路径", "clarify");
  query.path ??= pathsByName[0]?.id;
  query.evidence ||= /依据|原文|证据|报告|异常|文档|凭证|提到|佐证/.test(t);
  const date = t.match(/(\d{4})\s*(?:[-/]|年)\s*(\d{1,2})\s*月?/);
  if (date) {
    if (
      Number(date[2]) < 1 ||
      Number(date[2]) > 12 ||
      /\d+\s*月\s*\d+|\d{4}-\d+-\d+|至|到\s*\d+月/.test(t)
    )
      return refuse("请指定单个完整月份", "clarify");
    const month = date[1] + "-" + date[2].padStart(2, "0");
    if (query.month && query.month !== month) return refuse("月份与所选条件不一致", "clarify");
    query.month = month;
  } else if (/\d+\s*月/.test(t)) {
    const month = t.match(/(\d+)\s*月/)?.[1];
    if (!query.month || Number(query.month.slice(5)) !== Number(month))
      return refuse("请补充统计年份和月份", "clarify");
  } else if (/\d{4}\s*年/.test(t)) return refuse("请指定统计月份", "clarify");
  const metric = m.measures?.find((x) => x.id === query.metric);
  if (metric && /(?:按|每).{1,10}(?:分别|分组|汇总|统计)/.test(t) && !q.group)
    return refuse("请明确分组字段并核对每条记录的唯一归属", "clarify");
  if (metric && /\d+\s*月/.test(t) && (t.match(/\d+\s*月/g)?.length ?? 0) > 1)
    return refuse("请指定单个统计月份", "clarify");
  const money = t
    .replaceAll("美元", " USD ")
    .replaceAll("人民币", " CNY ")
    .replaceAll("日元", " JPY ")
    .replaceAll("欧元", " EUR ");
  const fields = m.concepts.flatMap((c) => c.props);
  if (
    metric?.currency &&
    [...money.toLowerCase().matchAll(/\b[a-z]{3}\b/gi)].some(
      (x) =>
        ["usd", "eur", "cny", "gbp", "jpy"].includes(x[0]) &&
        x[0] !== normalize(metric.currency ?? ""),
    )
  )
    return refuse("请求币种与指标口径不一致", "clarify");
  if (metric && !query.path) {
    const paths =
      m.paths?.filter((p) =>
        m.relations.some(
          (r) => r.id === p.first && (p.reverseFirst ? r.to : r.from) === metric.concept,
        ),
      ) ?? [];
    if (paths.length === 1 && (query.evidence || query.root || (t && !q.metric)))
      query.path = paths[0].id;
    if (paths.length > 1 && query.evidence)
      return refuse("存在多条证据路径，请指定其中一条", "clarify");
  }
  if (
    metric?.filters?.some(
      (f) =>
        f.op === "eq" &&
        fields.find((x) => x.id === f.field)?.choices.some((v) => v !== f.value && exact(t, v)),
    )
  )
    return refuse("请求筛选与发布口径不一致", "clarify");
  const known = new Set<string>();
  const refs = new Map<string, Row[]>();
  for (const c of m.concepts) {
    const props = propsOf(m, c);
    const keys = props.filter((f) => f.key);
    const names = props.filter((f) => !f.key && /名|称|name|title/i.test(f.label));
    const population = rows.filter((r) => r.concept === c.id);
    const byKey = population.filter(
      (r) =>
        keys.length > 0 &&
        keys.every((f) => !empty(r.values[f.id]) && exact(t, String(r.values[f.id]))),
    );
    const found = byKey.length
      ? byKey
      : population.filter((r) =>
          names.some((f) => !empty(r.values[f.id]) && exact(t, String(r.values[f.id]))),
        );
    if (found.length) {
      refs.set(c.id, found);
      for (const r of found) for (const p of keys) known.add(normalize(String(r.values[p.id])));
    } else if (keys.length > 1) {
      for (const key of keys) {
        const values = new Set(
          population.map((r) => String(r.values[key.id] ?? "")).filter((v) => exact(t, v)),
        );
        if (values.size > 1) return refuse("请限定一个业务范围", "clarify");
        for (const value of values) {
          query.filters.push({ field: key.id, value });
          known.add(normalize(value));
        }
      }
    }
  }
  if ([...t.matchAll(/\b[a-z]+[-_]*\d+\b/g)].some((x) => !known.has(x[0])))
    return refuse("没有匹配到该业务编号");
  if (
    metric &&
    [...t.matchAll(/\b([a-z])\b/gi)].some(
      (x) => !known.has(x[1]) && !query.filters.some((f) => normalize(f.value) === x[1]),
    )
  )
    return refuse("无法识别该范围，请指定筛选属性和取值", "clarify");
  if (refs.size > 1) return refuse("请指定一个查询起点", "clarify");
  const hits = [...refs.values()][0] ?? [];
  if (hits.length && !hits.some((x) => x.id === q.root)) {
    if (hits.length > 1 || q.root)
      return refuse(
        "同名或多个匹配，请选择业务编号",
        "clarify",
        hits.slice(0, 20).map((r) => reference(m, r)),
      );
    query.root = hits[0].id;
  }
  if (!query.metric && !query.path && query.root && !query.evidence) {
    const root = rows.find((r) => r.id === query.root);
    const targets = matches.filter((x) => x.kind === "对象" && x.id !== root?.concept);
    if (targets.length > 1 || (query.target && targets.length && query.target !== targets[0].id))
      return refuse("存在多个关联对象，请指定一个目标", "clarify");
    query.target ??= targets[0]?.id;
    if (root && query.target) {
      const direct = m.relations.filter(
        (r) =>
          (r.from === root.concept && r.to === query.target) ||
          (r.to === root.concept && r.from === query.target),
      );
      const routes =
        m.paths?.filter((p) => {
          const first = m.relations.find((r) => r.id === p.first);
          const second = m.relations.find((r) => r.id === p.second);
          return (
            first &&
            second &&
            (p.reverseFirst ? first.to : first.from) === root.concept &&
            (p.reverseFirst ? first.from : first.to) ===
              (p.reverseSecond ? second.to : second.from) &&
            (p.reverseSecond ? second.from : second.to) === query.target
          );
        }) ?? [];
      if (routes.length + direct.length > 1)
        return refuse("存在多条关系路径，请指定已发布的路径名称", "clarify");
      if (!direct.length && !routes.length) return refuse("未找到可达目标的已发布关系路径");
      if (routes.length) query.path = routes[0].id;
    }
  }
  if (!query.metric && !query.root && !query.path && !query.evidence)
    return refuse("没有匹配到已发布的指标、对象或路径");
  if (!query.metric && !query.evidence && /金额|总额|合计|平均|占比|率|总数/.test(t))
    return refuse("未找到对应指标");
  return intentSchema.parse(query);
}
function localDate(value: unknown) {
  if (typeof value !== "string") return "";
  if (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  )
    return value;
  if (!/^\d{4}-\d\d-\d\dT.*(Z|[+-]\d\d:\d\d)$/.test(value) || !Number.isFinite(Date.parse(value)))
    return "";
  return new Date(Date.parse(value) + 8 * 3600000).toISOString().slice(0, 10);
}
export const graphLimits = { depth: 2, edges: 50000, visits: 100000 } as const;
class GraphLimit extends Error {}
export function executeIntent(m: Model, rows: Row[], q: Intent): Result {
  try {
    return evaluate(m, rows, q);
  } catch (error) {
    if (!(error instanceof GraphLimit)) throw error;
    return { answer: refuse("关系计算超过预算，请缩小查询范围", "clarify"), scope: new Set() };
  }
}
function evaluate(m: Model, rows: Row[], q: Intent): Result {
  const stop = (message: string, status: Status = "unanswerable"): Result => ({
    answer: refuse(message, status),
    scope: new Set(),
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const ref = (r: Row) => reference(m, r);
  const metric = m.measures?.find((x) => x.id === q.metric);
  const rule = m.paths?.find((x) => x.id === q.path);
  if (q.analysis) return analyse(m, rows, q, ref);
  const root = q.root ? byId.get(q.root) : undefined;
  if (q.term) {
    const x = glossary(m).find((v) => v.id === q.term);
    if (!x) return stop("术语不存在");
    const def = m.measures?.find((d) => d.id === x.id);
    const c = m.concepts.find((d) => d.id === x.id);
    return {
      answer: {
        status: "answered",
        message: [
          x.kind + " · " + x.label,
          x.aliases,
          x.description,
          x.steward && "负责人 " + x.steward,
          c &&
            propsOf(m, c)
              .map((p) => p.label)
              .join("、"),
        ]
          .filter(Boolean)
          .join(" · "),
        formula: def ? formula(m, def) : undefined,
      },
      scope: new Set(),
    };
  }
  if ((q.metric && !metric) || (q.path && !rule) || (q.root && !root))
    return stop("查询对象或口径不可用");
  if (q.month && !metric?.timeField) return stop("该口径没有配置日期字段", "clarify");
  if (!metric && (q.filters.length || q.group)) return stop("请先指定筛选指标", "clarify");
  const edges = new Map<string, Proof[]>();
  let edgeCount = 0,
    visits = 0;
  if (rule && !metric && root) {
    const first = m.relations.find((r) => r.id === rule.first),
      second = m.relations.find((r) => r.id === rule.second);
    if (
      !first ||
      !second ||
      (rule.reverseFirst ? first.to : first.from) !== root.concept ||
      (rule.reverseFirst ? first.from : first.to) !==
        (rule.reverseSecond ? second.to : second.from) ||
      (q.target && q.target !== (rule.reverseSecond ? second.from : second.to))
    )
      return stop("路径与查询起点或目标不一致", "clarify");
  }
  const push = (a: Row, b: Row, relation: string, via: string, reverse: boolean) => {
    const list = edges.get(a.id) ?? [];
    list.push({ from: ref(a), to: ref(b), relation, via, reverse });
    edges.set(a.id, list);
  };
  const populations = new Map<string, Row[]>();
  for (const row of rows) {
    const list = populations.get(row.concept) ?? [];
    list.push(row);
    populations.set(row.concept, list);
  }
  for (const r of m.relations)
    for (const row of populations.get(r.from) ?? []) {
      for (const id of new Set(idsOf(row.values[r.id]))) {
        const other = byId.get(id);
        if (other?.concept !== r.to || (other.id === row.id && !r.self)) continue;
        if (++edgeCount > graphLimits.edges) throw new GraphLimit();
        push(row, other, r.id, r.label, false);
        push(other, row, r.id, r.inverse, true);
      }
    }
  const adjacent = (id: string) => {
    const list = edges.get(id) ?? [];
    visits += list.length;
    if (visits > graphLimits.visits) throw new GraphLimit();
    return list;
  };
  const direct = (r: Row) => adjacent(r.id);
  if (q.hops) {
    if (!root || metric || q.path || q.term || q.month || q.group || q.filters.length)
      return stop("逐跳查询需要唯一的起点", "clarify");
    let layer = new Map<string, Proof[]>([[root.id, []]]);
    let owner = root.concept;
    for (const hop of q.hops) {
      const rel = m.relations.find((r) => r.id === hop.relation);
      if (!rel || (hop.reverse ? rel.to : rel.from) !== owner)
        return stop("关系方向或路径不连续", "clarify");
      owner = hop.reverse ? rel.from : rel.to;
      const next = new Map<string, Proof[]>();
      for (const [id, path] of layer)
        for (const edge of adjacent(id)) {
          if (
            edge.relation !== hop.relation ||
            edge.reverse !== hop.reverse ||
            edge.to.id === root.id ||
            path.some((p) => p.from.id === edge.to.id) ||
            next.has(edge.to.id)
          )
            continue;
          next.set(edge.to.id, [...path, edge]);
        }
      layer = next;
    }
    if (q.target && q.target !== owner) return stop("路径终点不一致", "clarify");
    const paths = [...layer.values()].slice(q.offset, q.offset + 100);
    return {
      answer: {
        status: "answered",
        message: "关联终点 " + layer.size + " 条",
        records: paths.map((p) => p[p.length - 1].to),
        paths,
        count: layer.size,
        truncated: layer.size > q.offset + 100,
      },
      scope: new Set([root.id, ...layer.keys()]),
    };
  }
  function follow(r: Row, path: NonNullable<Model["paths"]>[number]) {
    return direct(r)
      .filter((a) => a.relation === path.first && a.reverse === path.reverseFirst)
      .flatMap((a) =>
        adjacent(a.to.id)
          .filter(
            (b) =>
              b.relation === path.second && b.reverse === path.reverseSecond && b.to.id !== r.id,
          )
          .map((b) => [a, b]),
      );
  }
  if (!metric) {
    if (!root && !q.evidence) return stop("请选择起点实例", "clarify");
    if (!root && rule) return stop("请选择路径的起点", "clarify");
    const proofs = root ? (rule ? follow(root, rule) : direct(root).map((e) => [e])) : [];
    const selected = proofs.filter(
      (p) => !q.target || byId.get(p[p.length - 1].to.id)?.concept === q.target,
    );
    const results = [...new Map(selected.map((p) => [p[p.length - 1].to.id, p])).values()];
    const page = results.slice(q.offset, q.offset + 100);
    const scope = new Set([...page.map((p) => p[p.length - 1].to.id), ...(root ? [root.id] : [])]);
    return {
      answer: {
        status: "answered",
        message: root
          ? ref(root).label + " · " + (rule?.label ?? "直接关联") + " " + results.length + " 条"
          : "已核验的文档事实",
        paths: page,
        records: page.map((p) => p[p.length - 1].to),
        count: results.length,
        truncated: results.length > q.offset + 100,
      },
      scope,
    };
  }
  const grain = m.concepts.find((c) => c.id === metric.concept);
  if (!grain) return stop("指标粒度失效");
  if (rule) {
    const start = m.relations.find((x) => x.id === rule.first);
    if (!start || (rule.reverseFirst ? start.to : start.from) !== grain.id)
      return stop("路径起点与指标粒度不符", "clarify");
  }
  const related = (r: Row) =>
    direct(r)
      .map((e) => byId.get(e.to.id))
      .filter((x): x is Row => !!x);
  // Several concrete concepts can inherit the same field. Resolve against
  // the metric grain first and reject ambiguous related dimensions.
  const grainFields = new Set(propsOf(m, grain).map((p) => p.id));
  const owners = new Map<string, typeof grain>();
  const owner = (field: string) => {
    if (grainFields.has(field)) return grain;
    if (owners.has(field)) return owners.get(field);
    const candidates = m.concepts.filter(
      (c) =>
        !c.abstract &&
        propsOf(m, c).some((p) => p.id === field) &&
        m.relations.some((r) => r.from === grain.id && r.to === c.id && !r.many),
    );
    if (candidates.length !== 1) return undefined;
    owners.set(field, candidates[0]);
    return candidates[0];
  };
  const targets = (r: Row, field: string) =>
    r.concept === owner(field)?.id ? [r] : related(r).filter((x) => x.concept === owner(field)?.id);
  for (const field of [...q.filters.map((f) => f.field), ...(q.group ? [q.group] : [])]) {
    const c = owner(field);
    if (!c) return stop("筛选属性不可用", "clarify");
    if (c !== grain) {
      const allowed = m.relations.filter((r) => r.from === grain.id && r.to === c.id && !r.many);
      if (
        allowed.length !== 1 ||
        m.relations.filter(
          (r) => [r.from, r.to].includes(c.id) && [r.from, r.to].includes(grain.id),
        ).length !== 1
      )
        return stop("维度无法唯一归属，需先定义分摊或连接规则", "clarify");
    }
  }
  if (root && root.concept !== grain.id) {
    const links = m.relations.filter(
      (r) => [r.from, r.to].includes(grain.id) && [r.from, r.to].includes(root.concept),
    );
    const end = m.relations.find((r) => r.id === rule?.second);
    if (
      links.length > 1 ||
      (!links.length && (!end || (rule?.reverseSecond ? end.from : end.to) !== root.concept))
    )
      return stop("起点无法唯一关联指标粒度，请选择已发布路径", "clarify");
  }
  let group = metricRows(metric, rows).filter((r) =>
    q.filters.every((f) => targets(r, f.field).some((x) => satisfies(x, { ...f, op: "eq" }))),
  );
  if (root) {
    const end = m.relations.find((r) => r.id === rule?.second);
    const byPath = rule && end && (rule.reverseSecond ? end.from : end.to) === root.concept;
    group = group.filter((r) =>
      root.concept === grain.id
        ? r.id === root.id
        : byPath && rule
          ? follow(r, rule).some((p) => p[1].to.id === root.id)
          : direct(r).some((e) => e.to.id === root.id),
    );
  }
  if (q.month && metric.timeField) {
    const field = metric.timeField;
    if (group.some((r) => !empty(r.values[field]) && !localDate(r.values[field])))
      return stop("日期格式或时区不明确", "clarify");
    group = group.filter((r) => localDate(r.values[field]).startsWith(q.month ?? ""));
  }
  if (metric.fn !== "ratio") group = group.filter((r) => !empty(r.values[metric.field]));
  if (metric.currencyField) {
    const field = metric.currencyField;
    if (
      group.some((r) => empty(r.values[field])) ||
      new Set(group.map((r) => r.values[field])).size > 1
    )
      return stop("存在混币或缺失币种，请限定单一币种", "clarify");
  }
  const paths: Proof[][] = [];
  const scope = new Set(group.map((r) => r.id));
  for (const r of group) {
    if (root) {
      const edge = direct(r).find((e) => e.to.id === root.id);
      if (edge) paths.push([edge]);
    }
    if (rule)
      for (const p of follow(r, rule)) {
        if (root && root.concept === byId.get(p[1].to.id)?.concept && p[1].to.id !== root.id)
          continue;
        scope.add(p[1].to.id);
        paths.push(p);
      }
  }
  const value = measure(metric, group);
  const unit =
    metric.currency || String(group[0]?.values[metric.currencyField ?? ""] ?? "") || metric.unit;
  const result: Answer = {
    value,
    unit,
    status: value === null ? "unanswerable" : "answered",
    count: group.length,
    formula: formula(m, metric),
    message: value === null ? "没有可参与计算的数据或数值超限" : metric.label,
    records: group.slice(q.offset, q.offset + 100).map(ref),
    paths: paths.slice(0, 100),
    truncated: group.length > q.offset + 100 || paths.length > 100,
  };
  if (metric.fn === "ratio" && metric.numerator) {
    const condition = metric.numerator;
    result.numerator = group.filter((r) => satisfies(r, condition)).length;
    result.denominator = group.length;
    if (!group.length) result.message = "分母为零，结果未知";
  }
  if (metric.scale && metric.fn === "sum" && value !== null)
    result.minor = Math.round(value * 10 ** metric.scale);
  if (q.group) {
    const groups = new Map<string, Row[]>();
    for (const r of group) {
      const values = targets(r, q.group);
      if (values.length > 1) return stop("分组将重复计入同一记录，需定义分摊规则", "clarify");
      const key = String(values[0]?.values[q.group] ?? "未填写");
      const list = groups.get(key) ?? [];
      list.push(r);
      groups.set(key, list);
    }
    if (groups.size > 100) return stop("分组超过 100 项，请缩小范围", "clarify");
    result.groups = [...groups].map(([key, list]) => ({
      key,
      count: list.length,
      value: measure(metric, list),
    }));
  }
  return { answer: result, scope };
}
