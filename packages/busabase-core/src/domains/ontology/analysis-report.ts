import { z } from "zod";
import {
  empty,
  measure,
  metricRows,
  normalize,
  propsOf,
  satisfies,
  type Model,
  type Row,
} from "./model";
import type { Answer, Intent, Result } from "./query";
const period = z.string().regex(/^(?:19|20|21)\d\d-(0[1-9]|1[0-2])$/);
export const analysisSchema = z.strictObject({
  from: period,
  to: period,
  metrics: z.array(z.string().min(1).max(150)).min(1).max(5),
  top: z.number().int().min(1).max(100).default(10),
  order: z.enum(["value", "mom", "yoy"]).default("value"),
  logic: z.enum(["all", "any"]).default("all"),
  pinGroup: z.boolean().optional(),
});
type Spec = z.infer<typeof analysisSchema>;
type Point = {
  month: string;
  value: number | null;
  previous: number | null;
  yearAgo: number | null;
  mom: number | null;
  yoy: number | null;
  count: number;
};
type Series = {
  metric: string;
  label: string;
  unit: string;
  total: number | null;
  points: Point[];
  ranking: {
    key: string;
    value: number | null;
    mom: number | null;
    yoy: number | null;
    count: number;
  }[];
};
export type Analysis = {
  from: string;
  to: string;
  series: Series[];
  order: Spec["order"];
  logic: Spec["logic"];
};
const ordinal = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(-2)) - 1;
export const periodLabel = (n: number) =>
  Math.floor(n / 12) + "-" + String((n % 12) + 1).padStart(2, "0");
export function analysisProblem(m: Model, q: Intent) {
  const spec = q.analysis;
  if (!spec) return;
  const ids = new Set(spec.metrics);
  const size = ordinal(spec.to) - ordinal(spec.from) + 1;
  if (size < 1 || size > 36) return "请选择连续的 1 至 36 个月";
  if (spec.pinGroup && (!q.group || q.filters.at(-1)?.field !== q.group || size !== 1))
    return "下钻条件需要与本月的排名维度一致";
  if (
    q.metric !== spec.metrics[0] ||
    ids.size !== spec.metrics.length ||
    q.term ||
    q.month ||
    q.candidate ||
    q.target ||
    q.root ||
    q.path ||
    q.hops?.length
  )
    return "请核对分析指标和月份，使用筛选条件限定分析范围";
  const defs = spec.metrics.map((id) => m.measures?.find((d) => d.id === id));
  const c = m.concepts.find((c) => c.id === defs[0]?.concept && !c.abstract);
  if (!c || defs.some((d) => !d || !d.timeField || d.concept !== c.id))
    return "请选择同一业务对象上已配置时间字段的指标";
  const fields = new Set(propsOf(m, c).map((p) => p.id));
  if (q.filters.some((f) => !fields.has(f.field)) || (q.group && !fields.has(q.group)))
    return "分析条件必须属于当前指标的业务对象";
}
const growth = (current: number | null, prior: number | null) =>
  current === null || prior === null || prior === 0 ? null : (current - prior) / Math.abs(prior);
function monthOf(v: unknown) {
  if (typeof v !== "string") return;
  if (
    /^\d{4}-\d\d-\d\d$/.test(v) &&
    Number.isFinite(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v
  )
    return v.slice(0, 7);
  if (/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v)))
    return new Date(Date.parse(v) + 28800000).toISOString().slice(0, 7);
}
export function analyse(
  m: Model,
  rows: Row[],
  q: Intent,
  ref: (r: Row) => NonNullable<Answer["records"]>[number],
): Result {
  const stop = (message: string): Result => ({
    answer: { status: "clarify", message },
    scope: new Set(),
  });
  const issue = analysisProblem(m, q);
  if (issue || !q.analysis) return stop(issue ?? "请指定月份");
  const spec = q.analysis;
  const start = ordinal(spec.from),
    end = ordinal(spec.to),
    series: Series[] = [];
  const scope = new Set<string>();
  const conditions = spec.pinGroup ? q.filters.slice(0, -1) : q.filters;
  const applicable = q.filters.length
    ? rows.filter((r) => {
        const test = (f: Intent["filters"][number]) => satisfies(r, { ...f, op: "eq" });
        if (spec.pinGroup && String(r.values[q.group!] ?? "未填写") !== q.filters.at(-1)?.value)
          return false;
        return (
          !conditions.length ||
          (spec.logic === "any" ? conditions.some(test) : conditions.every(test))
        );
      })
    : rows;
  for (const id of spec.metrics) {
    const d = m.measures!.find((x) => x.id === id)!;
    const buckets = new Map<number, Row[]>();
    const units = new Set<string>();
    for (const row of metricRows(d, applicable)) {
      if (d.fn !== "ratio" && empty(row.values[d.field])) continue;
      const date = monthOf(row.values[d.timeField!]);
      if (!date) return stop("存在缺失或无效的时间，请先核对记录");
      const n = ordinal(date);
      if (n < start - 12 || n > end || (n < start - 1 && n > end - 12)) continue;
      if (d.currencyField) {
        const currency = row.values[d.currencyField];
        if (empty(currency)) return stop("存在缺失币种，请先核对记录");
        units.add(String(currency));
      }
      const bucket = buckets.get(n) ?? [];
      bucket.push(row);
      buckets.set(n, bucket);
      if (n >= start) scope.add(row.id);
    }
    if (units.size > 1) return stop("对比期间存在混币，请限定单一币种");
    const at = (n: number) => buckets.get(n) ?? [];
    const calculate = (set: Row[]) => (set.length ? measure(d, set) : null);
    const points: Point[] = [];
    const current: Row[] = [];
    for (let n = start; n <= end; n++) {
      const set = at(n),
        value = calculate(set),
        previous = calculate(at(n - 1)),
        yearAgo = calculate(at(n - 12));
      for (const r of set) current.push(r);
      points.push({
        month: periodLabel(n),
        value,
        previous,
        yearAgo,
        mom: growth(value, previous),
        yoy: growth(value, yearAgo),
        count: set.length,
      });
    }
    const ranking: Series["ranking"] = [];
    if (q.group) {
      const split = (set: Row[]) => {
        const grouped = new Map<string, Row[]>();
        for (const row of set) {
          const key = String(row.values[q.group!] ?? "未填写");
          const values = grouped.get(key) ?? [];
          values.push(row);
          grouped.set(key, values);
        }
        return grouped;
      };
      const last = split(at(end)),
        prior = split(at(end - 1)),
        year = split(at(end - 12));
      if (last.size > 1000) return stop("分组过多，请缩小范围");
      for (const [key, set] of last) {
        const value = calculate(set);
        ranking.push({
          key,
          count: set.length,
          value,
          mom: growth(value, calculate(prior.get(key) ?? [])),
          yoy: growth(value, calculate(year.get(key) ?? [])),
        });
      }
      ranking.sort(
        (a, b) =>
          (b[spec.order] ?? -Infinity) - (a[spec.order] ?? -Infinity) ||
          a.key.localeCompare(b.key, "zh-CN"),
      );
    }
    series.push({
      metric: id,
      label: d.label,
      unit: d.fn === "ratio" ? "%" : d.currency || [...units][0] || d.unit,
      total: calculate(current),
      points,
      ranking: ranking.slice(0, spec.top),
    });
  }
  const records = rows.filter((r) => scope.has(r.id));
  return {
    scope,
    answer: {
      status: records.length ? "answered" : "unanswerable",
      message: records.length ? "区间分析" : "区间内没有可计算的记录",
      count: records.length,
      records: records.slice(q.offset, q.offset + 100).map(ref),
      truncated: records.length > q.offset + 100,
      analysis: { from: spec.from, to: spec.to, series, order: spec.order, logic: spec.logic },
    },
  };
}

export function parseAnalysis(m: Model, question: string, base: Intent): Intent | undefined {
  const text = normalize(question);
  const match = text.match(
    /^(\d{4})[-年](\d{1,2})月?\s*(?:到|至|~)\s*(\d{4})[-年](\d{1,2})月?\s*(.+)$/u,
  );
  if (!match) return;
  const from = match[1] + "-" + match[2].padStart(2, "0"),
    to = match[3] + "-" + match[4].padStart(2, "0");
  let tail = match[5];
  const grouping = tail.match(/^按(.+?)(?:分组|统计|汇总)/);
  if (grouping) tail = tail.slice(grouping[0].length);
  const metricText = tail.replace(/(?:的|趋势|同比|环比|排名|对比|和|、|[?。,\s])+$/gu, "");
  const ids: string[] = [];
  for (const s of metricText.split(/[、,和与]/)) {
    const ds = m.measures?.filter((d) =>
      [d.label, ...(d.aliases ?? "").split(/[,，、;；\n]/)].some(
        (n) => s.trim() && normalize(n) === s.trim(),
      ),
    );
    if (ds?.length !== 1) return;
    ids.push(ds[0].id);
  }
  const c = m.concepts.find((c) => c.id === m.measures?.find((d) => d.id === ids[0])?.concept);
  const group =
    grouping && c ? propsOf(m, c).find((p) => normalize(p.label) === grouping[1])?.id : base.group;
  if (
    (grouping && !group) ||
    (base.group && group !== base.group) ||
    (base.metric && base.metric !== ids[0])
  )
    return;
  const spec = analysisSchema.safeParse({
    from,
    to,
    metrics: ids,
    order: tail.includes("同比排名") ? "yoy" : tail.includes("环比排名") ? "mom" : "value",
  });
  if (spec.success) return { ...base, group, metric: ids[0], analysis: spec.data };
}
