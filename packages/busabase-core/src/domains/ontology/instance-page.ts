import "server-only";
import { and, eq, inArray, isNull, notInArray, or, sql, type SQL } from "drizzle-orm";
import { getContextSpaceId } from "../../context";
import type { DbInstance } from "../../db";
import {
  busabaseRecords as records,
  busabaseCommits as commits,
  busabaseOperations as ops,
} from "../../db/schema";
import { bindings, fail, inspect } from "./merge";
import { pageAggregate } from "./metrics-sql";
import { idsOf, propsOf, traverse, type Row, type Model } from "./model";
import { teamScope } from "./team";
import { ontModels, ontVersions } from "./schema";

type Plan = Awaited<ReturnType<typeof bindings>>["plans"][number];
const pageSize = 50;
export function visibleModel(m: Model): Model {
  const denied = new Set(teamScope()?.denied);
  if (!denied.size) return m;
  const blocked = new Set(
    m.concepts
      .filter(
        (c) =>
          denied.has(c.id) ||
          denied.has(c.parent) ||
          propsOf(m, c).some((p) => p.key && denied.has(p.id)),
      )
      .map((c) => c.id),
  );
  const relations = m.relations.filter(
    (r) => !denied.has(r.id) && !blocked.has(r.from) && !blocked.has(r.to),
  );
  const concepts = m.concepts
    .filter((c) => !blocked.has(c.id))
    .map((c) => {
      const props = c.props.filter((p) => !denied.has(p.id));
      const allowed = new Set([
        ...propsOf(m, c)
          .filter((p) => !denied.has(p.id))
          .map((p) => p.id),
        ...relations.filter((r) => r.from === c.id).map((r) => r.id),
      ]);
      return {
        ...c,
        props,
        mapping: Object.fromEntries(Object.entries(c.mapping).filter(([id]) => allowed.has(id))),
      };
    });
  const measures = m.measures?.filter(
    (d) =>
      !blocked.has(d.concept) &&
      ![
        d.id,
        d.field,
        d.timeField,
        d.currencyField,
        d.numerator?.field,
        ...(d.filters ?? []).map((f) => f.field),
      ].some((x) => x && denied.has(x)),
  );
  return { ...m, concepts, relations, measures, paths: [] };
}
function allowedRows() {
  const denied = teamScope()?.denied;
  return denied?.length ? notInArray(records.id, denied) : undefined;
}
export async function workbenchRows(db: DbInstance, m: Model, compact = false) {
  if (!compact) return inspect(db, m);
  m = visibleModel(m);
  const { plans, issues } = await bindings(db, m);
  if (!plans.length || issues.length) return inspect(db, m);
  const totals = await db
    .select({ base: records.baseId, n: sql<number>`count(*)::int` })
    .from(records)
    .where(
      and(
        eq(records.spaceId, getContextSpaceId()),
        allowedRows(),
        isNull(records.archivedAt),
        inArray(
          records.baseId,
          plans.map(({ c }) => c.base),
        ),
      ),
    )
    .groupBy(records.baseId);
  if (totals.reduce((n, r) => n + r.n, 0) <= 200) return inspect(db, m);
  return {
    rows: [] as Row[],
    issues,
    counts: Object.fromEntries(
      plans.map(({ c }) => [c.id, totals.find((r) => r.base === c.base)?.n ?? 0]),
    ),
  };
}

function rowScope(base: string) {
  return and(
    eq(records.baseId, base),
    allowedRows(),
    eq(records.spaceId, getContextSpaceId()),
    isNull(records.archivedAt),
  );
}
const commitJoin = () =>
  and(eq(records.headCommitId, commits.id), eq(commits.spaceId, getContextSpaceId()));

async function fetchRows(
  db: DbInstance,
  { c, map }: Plan,
  where: SQL | undefined,
  limit: number,
  offset = 0,
): Promise<Row[]> {
  const data = await db
    .select({
      id: records.id,
      head: records.headCommitId,
      cr: ops.changeRequestId,
      values: commits.payload,
    })
    .from(records)
    .innerJoin(commits, commitJoin())
    .leftJoin(ops, and(eq(ops.id, commits.operationId), eq(ops.spaceId, getContextSpaceId())))
    .where(and(rowScope(c.base), where))
    .orderBy(records.createdAt, records.id)
    .limit(limit)
    .offset(offset);
  const denied = new Set(teamScope()?.denied);
  return data.map((r) => ({
    ...r,
    cr: denied.size ? null : r.cr,
    concept: c.id,
    values: Object.fromEntries(
      Object.entries(map).map(([id, slug]) => {
        const v = r.values[slug] ?? null;
        if (!denied.size || c.props.some((p) => p.id === id)) return [id, v];
        return [
          id,
          Array.isArray(v)
            ? v.filter((x) => !denied.has(String(x)))
            : denied.has(String(v))
              ? null
              : v,
        ];
      }),
    ),
  }));
}

async function neighbors(db: DbInstance, m: Model, plans: Plan[], root: Row, depth: number) {
  const found = new Map([[root.id, root]]);
  let layer = [root];
  let truncated = false;
  outer: for (let hop = 0; hop < depth && layer.length; hop++) {
    const next: Row[] = [];
    for (const plan of plans) {
      const terms: SQL[] = [];
      for (const rel of m.relations) {
        if (rel.to === plan.c.id) {
          const targets = new Set<string>();
          for (const r of layer)
            if (r.concept === rel.from) {
              for (const id of idsOf(r.values[rel.id])) {
                if (!found.has(id)) targets.add(id);
                if (targets.size > 500) {
                  truncated = true;
                  break;
                }
              }
              if (targets.size > 500) break;
            }
          if (targets.size) terms.push(inArray(records.id, [...targets]));
        }
        if (rel.from === plan.c.id) {
          const ids = layer.filter((r) => r.concept === rel.to).map((r) => r.id);
          if (ids.length)
            terms.push(
              sql`(${commits.payload}->${plan.map[rel.id]}::text) ?| array[${sql.join(
                ids.map((id) => sql`${id}`),
                sql`,`,
              )}]::text[]`,
            );
        }
      }
      if (!terms.length) continue;
      const rows = await fetchRows(db, plan, or(...terms), 501);
      if (rows.length > 500) truncated = true;
      for (const row of rows)
        if (!found.has(row.id)) {
          if (found.size >= 201) {
            truncated = true;
            break outer;
          }
          next.push(row);
          found.set(row.id, row);
        }
    }
    layer = next;
  }
  const rows = [...found.values()];
  const graph = traverse(m, rows, root.id, depth);
  return { rows, steps: graph.steps, truncated: graph.truncated || truncated };
}

type PageRequest = {
  id: string;
  version?: number;
  concept?: string;
  offset?: number;
  search?: string;
  refs?: string[];
  row?: string;
  depth?: number;
};
export async function instancePage(db: DbInstance, q: PageRequest) {
  const space = getContextSpaceId();
  return db.transaction(
    async (tx) => {
      const client = tx as unknown as DbInstance;
      const [current] = await tx
        .select({ body: ontVersions.body })
        .from(ontVersions)
        .innerJoin(
          ontModels,
          and(
            eq(ontModels.id, ontVersions.modelId),
            eq(ontModels.space, space),
            eq(ontModels.active, ontVersions.version),
          ),
        )
        .where(
          and(
            eq(ontVersions.space, space),
            eq(ontVersions.modelId, q.id),
            eq(ontVersions.version, q.version ?? 0),
          ),
        );
      if (!current) fail("发布版本已变化，请刷新");
      const m = visibleModel(current.body);
      const { plans, issues } = await bindings(client, m);
      if (issues.length) fail("映射已变化，请先核对发布版");
      if (q.refs) {
        const rows: Row[] = [];
        for (const p of plans) {
          const missing = q.refs.filter((id) => !rows.some((r) => r.id === id));
          if (!missing.length) break;
          rows.push(...(await fetchRows(client, p, inArray(records.id, missing), missing.length)));
        }
        return { rows };
      }
      const plan = plans.find((p) => p.c.id === q.concept);
      if (!plan) fail("请选择已发布对象");
      if (q.row) {
        const [root] = await fetchRows(client, plan, eq(records.id, q.row), 1);
        if (!root) fail("记录已变化，请刷新");
        return neighbors(client, m, plans, root, q.depth ?? 1);
      }
      const { c, map } = plan;
      const text = (slug: string) => sql`${commits.payload}->>${slug}::text`;
      const search = q.search?.trim();
      const where = search
        ? or(
            ...propsOf(m, c).map(
              (p) => sql`strpos(lower(${text(map[p.id])}),lower(${search}::text))>0`,
            ),
          )
        : undefined;
      const aggregates: Record<string, SQL<number | null>> = {};
      for (const d of m.measures ?? [])
        if (d.concept === c.id) aggregates[d.id] = pageAggregate(d, map);
      const [summary] = await tx
        .select({ _total: sql<number>`count(*)::int`, ...aggregates })
        .from(records)
        .innerJoin(commits, commitJoin())
        .where(and(rowScope(c.base), where));
      const { _total: total, ...metrics } = summary;
      const offset = Math.min(
        q.offset ?? 0,
        Math.max(0, Math.floor((total - 1) / pageSize) * pageSize),
      );
      const rows = await fetchRows(client, plan, where, pageSize, offset);
      return { rows, offset, total, metrics };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
