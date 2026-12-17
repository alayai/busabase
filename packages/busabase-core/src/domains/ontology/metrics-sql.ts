import "server-only";
import { and, eq, isNull, notInArray, sql, type SQL } from "drizzle-orm";
import { getContextSpaceId } from "../../context";
import type { DbInstance } from "../../db";
import { busabaseCommits as commits, busabaseRecords as records } from "../../db/schema";
import { propsOf, type Filter, type Model, type Metric, normalize } from "./model";
import { formula, reference, refuse, type Intent, type Result } from "./query";
import { teamScope } from "./team";
import type { Binding } from "./validation-index";

const text = (slug: string) => sql`${commits.payload}->>${slug}::text`;
const nonblank = (slug: string) =>
  sql`nullif(regexp_replace(${text(slug)},'^[[:space:]]+|[[:space:]]+$','','g'),'')`;
const number = (slug: string) =>
  sql`case when jsonb_typeof(${commits.payload}->${slug}::text)='number' then (${text(slug)})::numeric end`;
function condition(map: Binding["map"], f: Filter): SQL {
  const slug = map[f.field];
  if (f.op === "gt" || f.op === "lt")
    return sql`${number(slug)} ${f.op === "gt" ? sql`>` : sql`<`} ${Number(f.value)}::numeric`;
  return sql`lower(normalize(${nonblank(slug)},NFKC)) ${f.op === "eq" ? sql`=` : sql`<>`} ${normalize(f.value)}::text`;
}
function metricWhere(d: Metric, map: Binding["map"]) {
  return and(
    ...(d.filters ?? []).map((f) => condition(map, f)),
    d.fn === "ratio" ? undefined : sql`${nonblank(map[d.field])} is not null`,
    d.currencyField && d.currency ? sql`${text(map[d.currencyField])}=${d.currency}` : undefined,
  );
}
function expression(d: Metric, map: Binding["map"], where?: SQL) {
  const filter = where ? sql`filter(where ${where})` : sql``;
  const count = sql<number>`(count(*) ${filter})::int`;
  const numerator = d.numerator
    ? sql<number>`(count(*) filter(where ${and(where, condition(map, d.numerator))}))::int`
    : sql<number>`0`;
  const currency = d.currencyField ? text(map[d.currencyField]) : undefined;
  const unit = currency ? sql<string>`min(${currency}) ${filter}` : sql<string>`''::text`;
  const mixed =
    currency && d.currencyField
      ? sql<boolean>`(count(distinct ${currency}) ${filter}>1 or count(${nonblank(map[d.currencyField])}) ${filter}<>${count})`
      : sql<boolean>`false`;
  const n = number(map[d.field]);
  const sum = sql`sum(${n}) ${filter}`;
  const result = d.fn === "avg" ? sql`avg(${n}) ${filter}` : sum;
  const unsafe = d.scale
    ? sql`or abs(${sum})>9007199254740991 or bool_or(abs(${n})>9007199254740991 or trunc(${n})<>${n}) ${filter}`
    : sql``;
  const value =
    d.fn === "count"
      ? count
      : d.fn === "ratio"
        ? sql<number | null>`${numerator}::float8/nullif(${count},0)`
        : sql<
            number | null
          >`case when count(${n}) ${filter}<>${count} ${unsafe} then null else (${result}/${10 ** (d.scale ?? 0)}::numeric)::float8 end`;
  return { count, numerator, unit, mixed, value };
}
export function pageAggregate(d: Metric, map: Binding["map"]) {
  const { mixed, value } = expression(d, map, metricWhere(d, map));
  return sql<number | null>`case when ${mixed} then null else ${value} end`;
}
export function supportsMetric(m: Model, intent: Intent) {
  if (intent.analysis || intent.hops) return false;
  if (
    !intent.metric ||
    intent.term ||
    intent.path ||
    intent.root ||
    intent.target ||
    intent.evidence ||
    intent.candidate
  )
    return false;
  const d = m.measures?.find((d) => d.id === intent.metric);
  const c = m.concepts.find((c) => c.id === d?.concept);
  if (!d || !c) return false;
  const fields = propsOf(m, c);
  if (intent.month && !fields.some((p) => p.id === d.timeField && p.kind === "date")) return false;
  return [...intent.filters.map((f) => f.field), ...(intent.group ? [intent.group] : [])].every(
    (k) => fields.some((p) => p.id === k),
  );
}

export function executeMetric(db: DbInstance, m: Model, plan: Binding, q: Intent): Promise<Result> {
  const d = m.measures?.find((v) => v.id === q.metric);
  if (!d || !supportsMetric(m, q)) throw Error("INVALID_METRIC_PLAN");
  const { c, map } = plan;
  const denied = teamScope()?.denied ?? [];
  const space = getContextSpaceId();
  const where = and(
    eq(records.baseId, c.base),
    eq(records.spaceId, space),
    isNull(records.archivedAt),
    denied.length ? notInArray(records.id, denied) : undefined,
    metricWhere(d, map),
    ...q.filters.map((f) => condition(map, { ...f, op: "eq" })),
    q.month && d.timeField ? sql`left(${text(map[d.timeField])},7)=${q.month}` : undefined,
  );
  const join = and(eq(commits.id, records.headCommitId), eq(commits.spaceId, space));
  const expr = expression(d, map);
  const scope = new Set<string>();
  const stop = (why: string) => ({ answer: refuse(why, "clarify"), scope });
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      await tx.execute(sql`set local lock_timeout = '1s'`);
      // Fetch the summary and the groups in one pass for grouped reports.
      const dimension = q.group ? sql<string>`coalesce(${text(map[q.group])},'未填写')` : undefined;
      const totals = dimension
        ? await tx
            .select({ key: sql<string>`bucket.group_key`, ...expr })
            .from(records)
            .innerJoin(commits, join)
            .innerJoin(sql`lateral (select ${dimension} as group_key) as bucket`, sql`true`)
            .where(where)
            .groupBy(sql`grouping sets ((bucket.group_key),())`)
            .orderBy(
              sql`grouping(bucket.group_key) desc`,
              sql`min((${records.createdAt}::text||'/'||${records.id}))`,
            )
            .limit(102)
        : [];
      const all = dimension
        ? totals[0]
        : (await tx.select(expr).from(records).innerJoin(commits, join).where(where))[0];
      if (all.mixed) return stop("存在混币或缺失币种，请限定单一币种");
      const groups: NonNullable<Result["answer"]["groups"]> = [];
      if (q.group) {
        const found = totals.slice(1).map(({ key, count, value }) => ({ key, count, value }));
        if (found.length > 100) return stop("分组超过 100 项，请缩小范围");
        groups.push(...found);
      }
      const page = await tx
        .select({ id: records.id, head: records.headCommitId, payload: commits.payload })
        .from(records)
        .innerJoin(commits, join)
        .where(where)
        .orderBy(records.createdAt, records.id)
        .limit(100)
        .offset(q.offset);
      const refs = page.map((r) =>
        reference(m, {
          id: r.id,
          head: r.head,
          concept: c.id,
          values: Object.fromEntries(
            propsOf(m, c)
              .filter((p) => p.key)
              .map((p) => [p.id, r.payload[map[p.id]]]),
          ),
        }),
      );
      const { count, value, numerator } = all;
      const answer: Result["answer"] = {
        count,
        value,
        unit: d.currency || all.unit || d.unit,
        formula: formula(m, d),
        message:
          value === null
            ? d.fn === "ratio"
              ? "分母为零，结果未知"
              : "没有可参与计算的数据或数值超限"
            : d.label,
        status: value === null ? "unanswerable" : "answered",
        records: refs,
        paths: [],
        truncated: count > q.offset + 100,
        ...(q.group ? { groups } : {}),
        ...(d.fn === "ratio" ? { numerator, denominator: count } : {}),
        ...(d.scale && d.fn === "sum" && value !== null
          ? { minor: Math.round(value * 10 ** d.scale) }
          : {}),
      };
      return { answer, scope };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
