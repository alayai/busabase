import "server-only";
import { createHash } from "node:crypto";
import process from "node:process";
import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { DbInstance } from "../../db";
import { getContextSpaceId } from "../../context";
import { busabaseCommits as commits, busabaseRecords as records } from "../../db/schema";
import { maxRows } from "./batches";
import {
  canonical,
  checkRows,
  empty,
  idsOf,
  normalize,
  propsOf,
  type Row,
  type Issue,
  type Model,
} from "./model";
import { ontValidationIndex as entries } from "./schema";

export type Binding = { c: Model["concepts"][number]; map: Record<string, string> };
export type Validation = {
  rows: Row[];
  issues: Issue[];
  validation?: {
    strategy: "full" | "incremental" | "reused";
    changed: number;
    examined: number;
    counts: Record<string, number>;
    stamp: string;
  };
};
type Mutation = { id: string; next?: Row };
const digest = (v: unknown) => createHash("sha256").update(canonical(v)).digest("hex");
const textArray = (a: string[]) =>
  sql`array(select jsonb_array_elements_text(${JSON.stringify(a)}::jsonb))`;
const whereModel = (space: string, model: string) =>
  and(eq(entries.space, space), eq(entries.model, model));
function constraintData(m: Model, plans: Binding[]) {
  const index = new Map(
    plans.map(({ c }) => {
      const props = propsOf(m, c);
      return [
        c.id,
        {
          base: c.base,
          keys: props.filter((p) => p.key),
          unique: props.filter((p) => p.unique),
          rels: m.relations.filter((r) => r.from === c.id),
        },
      ];
    }),
  );
  const value = (v: unknown) => (typeof v === "string" ? normalize(v) : v);
  return (row: Row) => {
    const info = index.get(row.concept);
    if (!info) throw Error("BINDING_CHANGED");
    const keys = [digest([row.concept, "key", info.keys.map((p) => value(row.values[p.id]))])];
    const targets: string[] = [];
    for (const p of info.unique)
      if (!empty(row.values[p.id])) keys.push(digest([row.concept, p.id, value(row.values[p.id])]));
    for (const r of info.rels)
      for (const target of idsOf(row.values[r.id])) {
        targets.push(target);
        if (r.oneToOne) keys.push(digest(["one", r.id, target]));
      }
    return { row: row.id, base: info.base, head: row.head, keys, targets };
  };
}

// Commits are immutable. Hash all active (base, record, head) tuples in one
// statement; each Base contributes its own count and ordered digest.
async function snapshot(db: DbInstance, space: string, plans: Binding[]) {
  const list = await db
    .select({
      base: records.baseId,
      n: sql<number>`count(*)::int`,
      hash: sql<string>`encode(sha256(convert_to(string_agg(length(${records.id})::text||':'||${records.id}||length(${records.headCommitId})::text||':'||${records.headCommitId},'' order by ${records.id} collate "C"),'UTF8')),'hex')`,
    })
    .from(records)
    .where(
      and(
        eq(records.spaceId, space),
        isNull(records.archivedAt),
        inArray(
          records.baseId,
          plans.map((p) => p.c.base),
        ),
      ),
    )
    .groupBy(records.baseId)
    .orderBy(records.baseId);
  const counts: Record<string, number> = {};
  for (const b of list) {
    if (b.n > maxRows) return;
    const plan = plans.find((p) => p.c.base === b.base);
    if (plan) counts[plan.c.id] = b.n;
  }
  return { counts, stamp: digest(list) };
}
async function readRows(
  db: DbInstance,
  space: string,
  plans: Binding[],
  ids?: string[],
  samples = false,
) {
  const rows: Row[] = [];
  if (ids && !ids.length) return rows;
  for (const { c, map } of plans) {
    const data = await db
      .select({ id: records.id, head: records.headCommitId, values: commits.payload })
      .from(records)
      .innerJoin(commits, and(eq(commits.id, records.headCommitId), eq(commits.spaceId, space)))
      .where(
        and(
          eq(records.spaceId, space),
          eq(records.baseId, c.base),
          isNull(records.archivedAt),
          ids ? sql`${records.id}=any(${textArray(ids)})` : undefined,
        ),
      )
      .orderBy(records.createdAt, records.id)
      .limit(samples ? 5 : maxRows + 1);
    for (const r of data)
      rows.push({
        ...r,
        concept: c.id,
        values: Object.fromEntries(Object.entries(map).map(([id, k]) => [id, r.values[k] ?? null])),
      });
  }
  return rows;
}

// Validate the changed rows, collision peers and incoming references to
// removed rows. Outgoing targets are loaded only for endpoint validation.
async function validateDelta(
  db: DbInstance,
  space: string,
  model: string,
  m: Model,
  plans: Binding[],
  changed: string[],
  next: Row[],
) {
  const compile = constraintData(m, plans);
  const keys = next.flatMap((r) => compile(r).keys);
  const peers = await db
    .select({ id: entries.row })
    .from(entries)
    .where(
      and(
        whereModel(space, model),
        or(
          sql`${entries.keys} && ${textArray(keys)}`,
          sql`${entries.targets} && ${textArray(changed)}`,
        ),
      ),
    )
    .limit(2001);
  if (peers.length > 2000) return;
  const excluded = new Set(changed);
  const local = [
    ...(await readRows(
      db,
      space,
      plans,
      peers.map((p) => p.id).filter((id) => !excluded.has(id)),
    )),
    ...next,
  ];
  const focus = new Set(local.map((r) => r.id));
  const targets = [...new Set(local.flatMap((r) => compile(r).targets))].filter(
    (id) => !focus.has(id) && !excluded.has(id),
  );
  if (targets.length > 4000) return;
  const endpoints = await readRows(db, space, plans, targets);
  return { issues: checkRows(m, [...local, ...endpoints], focus), examined: focus.size };
}

async function persist(
  db: DbInstance,
  space: string,
  model: string,
  m: Model,
  plans: Binding[],
  rows: Row[],
  shape: string,
  stamp: string,
  changes?: string[],
) {
  await db
    .delete(entries)
    .where(
      and(whereModel(space, model), changes ? inArray(entries.row, ["", ...changes]) : undefined),
    );
  const compile = constraintData(m, plans);
  for (let i = 0; i < rows.length; i += 2000) {
    const data = rows.slice(i, i + 2000).map(compile);
    await db.execute(sql`insert into ont_validation_index(space_id,model_id,record_id,base_id,head_id,keys,targets)
      select ${space},${model},x."row",x.base,x.head,x.keys,x.targets
      from jsonb_to_recordset(${JSON.stringify(data)}::jsonb) as x("row" text,base text,head text,keys text[],targets text[])`);
  }
  await db
    .insert(entries)
    .values({ space, model, row: "", base: shape, head: stamp, keys: [], targets: [] });
}

export async function validateIndexed(
  db: DbInstance,
  model: string,
  m: Model,
  plans: Binding[],
  sample: boolean,
  full: (db: DbInstance) => Promise<Validation>,
  mutation?: Mutation,
): Promise<Validation> {
  const fallback = async (client: DbInstance) => {
    const result = await full(client);
    if (!mutation) return result;
    const rows = result.rows.filter((r) => r.id !== mutation.id);
    if (mutation.next) rows.push(mutation.next);
    return { rows, issues: checkRows(m, rows) };
  };
  if (
    !plans.length ||
    process.env.PG_DATABASE_URL?.startsWith("pglite:") ||
    process.env.ONTOLOGY_INDEX === "off" ||
    process.env.ONTOLOGY_READ_ONLY === "1"
  )
    return fallback(db);
  const [installed] = (await db.execute(
    sql`select to_regclass('public.ont_validation_index') is not null as ready`,
  )) as { ready: boolean }[];
  if (!installed?.ready) return fallback(db);
  const space = getContextSpaceId();
  const shape = digest(["index-2", m, plans.map((p) => p.map)]);
  return db.transaction(async (tx) => {
    const client = tx as unknown as DbInstance;
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"validation:" + space + ":" + model},0))`,
    );
    const before = await snapshot(client, space, plans);
    if (!before) return fallback(client);
    const [marker] = await tx
      .select()
      .from(entries)
      .where(and(whereModel(space, model), eq(entries.row, "")));
    const known = marker?.base === shape;
    let strategy: "full" | "incremental" | "reused" = "reused",
      changed = 0,
      examined = 0;
    if (!known || marker.head !== before.stamp) {
      let updates: string[] | undefined;
      let rows: Row[] = [];
      if (known) {
        const delta = (await tx.execute(sql`select coalesce(r.id,i.record_id) as id from
          (select id,base_id,head_commit_id from busabase_records where space_id=${space} and archived_at is null and base_id=any(${textArray(plans.map((p) => p.c.base))})) r
          full join (select record_id,base_id,head_id from ont_validation_index where space_id=${space} and model_id=${model} and record_id<>'') i
          on r.id=i.record_id where r.base_id is distinct from i.base_id or r.head_commit_id is distinct from i.head_id limit 501`)) as {
          id: string;
        }[];
        if (delta.length && delta.length <= 500) {
          const ids = delta.map((r) => String(r.id));
          rows = await readRows(client, space, plans, ids);
          const result = await validateDelta(client, space, model, m, plans, ids, rows);
          if (result && !result.issues.length) {
            updates = ids;
            strategy = "incremental";
            examined = result.examined;
            changed = ids.length;
          }
        }
      }
      if (!updates) {
        strategy = "full";
        const result = await full(client);
        if (result.issues.length) return mutation ? fallback(client) : result;
        if (result.rows.length !== Object.values(before.counts).reduce((a, b) => a + b, 0))
          return fallback(client);
        rows = result.rows;
        examined = changed = rows.length;
      }
      if ((await snapshot(client, space, plans))?.stamp !== before.stamp) return fallback(client);
      await persist(client, space, model, m, plans, rows, shape, before.stamp, updates);
    }
    if (mutation) {
      const result = await validateDelta(
        client,
        space,
        model,
        m,
        plans,
        [mutation.id],
        mutation.next ? [mutation.next] : [],
      );
      if (!result) return fallback(client);
      return { rows: [], issues: result.issues };
    }
    return {
      rows: sample ? await readRows(client, space, plans, undefined, true) : [],
      issues: [],
      validation: { strategy, changed, examined, ...before },
    };
  });
}
