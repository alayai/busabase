import "server-only";
import postgres from "postgres";
import { and, eq, isNull } from "drizzle-orm";
import type { DbInstance } from "../../db";
import { getContextSpaceId } from "../../context";
import { sourceFor } from "./assertions";
import { sensitiveColumn } from "./catalog";
import {
  configured,
  hash,
  resolveProfile,
  SourceError,
  unavailable,
  type SourceRow,
} from "./connectors";
import { fuse, type Feed } from "./fusion";
import { propsOf, type Model, type Row } from "./model";
import { ontSources } from "./schema";
import { sourceAllowed, teamScope, assertCurrent } from "./team";

function mapping(s: SourceRow, m: Model) {
  const config = configured(s);
  if (config.kind !== "postgres" || /^(pg_|information_schema$)/i.test(config.schema))
    return unavailable("SCOPE_DENIED");
  const p = resolveProfile(config);
  const grant = Array.isArray(s.config.columns) ? new Set(s.config.columns) : null;
  const tables = p.queryTables
    ?.filter((t) => t.schema === config.schema && t.model === s.modelId)
    .filter((t) => !grant || Object.keys(t.fields).some((k) => grant.has(t.concept + "/" + k)))
    .map((t) => {
      const fields = Object.fromEntries(
        Object.entries(t.fields).filter(([k]) => !grant || grant.has(t.concept + "/" + k)),
      );
      const blocked = Object.entries(t.fields)
        .filter(([k]) => grant && !grant.has(t.concept + "/" + k))
        .map(([, col]) => col);
      const links = Object.fromEntries(
        Object.entries(t.links).filter(([, cols]) => !cols.some((col) => blocked.includes(col))),
      );
      return { ...t, fields, links };
    });
  if (!tables?.length || new Set(tables.map((t) => t.concept)).size !== tables.length)
    return unavailable("SCOPE_DENIED");
  for (const t of tables) {
    const c = m.concepts.find((c) => c.id === t.concept && !c.abstract);
    if (!c) return unavailable("EXTERNAL_MAPPING");
    const fields = propsOf(m, c);
    if (
      !fields.some((f) => f.key) ||
      Object.keys(t.fields).some((k) => !fields.some((f) => f.id === k)) ||
      fields.some((f) => (f.key || f.required) && !Object.hasOwn(t.fields, f.id)) ||
      new Set(Object.values(t.fields)).size !== Object.keys(t.fields).length
    )
      return unavailable("EXTERNAL_MAPPING");
    for (const [id, cols] of Object.entries(t.links)) {
      const r = m.relations.find((r) => r.id === id && r.from === c.id && !r.many);
      const target = m.concepts.find((k) => k.id === r?.to);
      if (!target || propsOf(m, target).filter((p) => p.key).length !== cols.length)
        return unavailable("EXTERNAL_MAPPING");
    }
    if (
      [
        ...Object.values(t.fields),
        ...Object.values(t.links).flat(),
        ...t.where.map((w) => w.column),
      ].some((col) => sensitiveColumn.test(col))
    )
      return unavailable("SCOPE_DENIED");
  }
  const included = new Set(tables.map((t) => t.concept));
  for (const t of tables)
    for (const rid of Object.keys(t.links)) {
      const target = m.relations.find((r) => r.id === rid)?.to;
      if (target && !included.has(target) && grant) delete t.links[rid];
    }
  return { p, tables };
}
export async function externalChoices(db: DbInstance, id: string, m: Model) {
  if (teamScope()?.denied.length) return [];
  const sources = await db
    .select()
    .from(ontSources)
    .where(
      and(
        eq(ontSources.space, getContextSpaceId()),
        eq(ontSources.modelId, id),
        eq(ontSources.kind, "postgres"),
        isNull(ontSources.disabled),
      ),
    );
  return sources.flatMap((s) => {
    if (!sourceAllowed(s.id)) return [];
    try {
      const { tables } = mapping(s, m);
      return [
        {
          id: s.id,
          name: s.name,
          objects: tables.map((t) => m.concepts.find((c) => c.id === t.concept)!.label),
        },
      ];
    } catch {
      return [];
    }
  });
}
async function readFeed(
  db: DbInstance,
  id: string,
  m: Model,
  source: string,
  signal?: AbortSignal,
) {
  const s = await sourceFor(db, id, source);
  const { p, tables } = mapping(s, m);
  const uri = process.env[p.credentialRef]!;
  if (!/^postgres(ql)?:\/\//.test(uri)) return unavailable("BAD_CONFIGURATION");
  const client = postgres(uri, {
    max: 1,
    prepare: false,
    connect_timeout: 4,
    idle_timeout: 3,
    onnotice: () => {},
  });
  const feed: Feed = { id: s.id, name: s.name, tables: [] };
  const deadline = AbortSignal.timeout(Math.min(15000, p.timeout));
  const abort = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const cancel = () => {
    void client.end({ timeout: 0 }).catch(() => {});
  };
  abort.addEventListener("abort", cancel, { once: true });
  try {
    abort.throwIfAborted();
    await client.begin("isolation level repeatable read read only", async (tx) => {
      const sql = tx as unknown as postgres.Sql;
      await sql`set local search_path=pg_catalog`;
      await sql`set local lock_timeout='1s'`;
      await sql`set local statement_timeout='5s'`;
      const [role] =
        await sql`select current_setting('transaction_read_only') as mode,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls,has_schema_privilege(${tables[0].schema},'CREATE') as writable from pg_roles where rolname=current_user`;
      if (
        !role ||
        role.mode !== "on" ||
        role.rolsuper ||
        role.rolcreatedb ||
        role.rolcreaterole ||
        role.rolbypassrls ||
        role.writable
      )
        return unavailable("READ_ONLY_REQUIRED");
      let count = 0;
      for (const t of tables) {
        abort.throwIfAborted();
        await sourceFor(db, id, source);
        const [access] = await sql`select c.oid,has_table_privilege(c.oid,'SELECT') as readable,
        has_table_privilege(c.oid,'UPDATE,DELETE,INSERT,TRUNCATE,TRIGGER') or has_any_column_privilege(c.oid,'INSERT,UPDATE') as writable
        from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=${t.schema} and c.relname=${t.table}
        and c.relkind in ('r','p') and not c.relispartition and c.relowner<>(select oid from pg_roles where rolname=current_user)`;
        if (!access?.readable) return unavailable("SCOPE_DENIED");
        if (access.writable) return unavailable("READ_ONLY_REQUIRED");
        const cols = [...new Set([...Object.values(t.fields), ...Object.values(t.links).flat()])];
        const projection = cols.map(
          (column, i) => sql`${i ? sql`,` : sql``} ${sql(column)}::text as ${sql("f" + i)}`,
        );
        const filters = t.where.map((w) => sql`and ${sql(w.column)}::text=${w.equals}`);
        const predicate = filters.length ? sql`${filters}` : sql``;
        const concept = m.concepts.find((c) => c.id === t.concept)!;
        const props = propsOf(m, concept);
        const rows: Feed["tables"][number]["rows"] = [];
        const keys = props.filter((f) => f.key).map((f) => t.fields[f.id]);
        const stream =
          sql`select ${projection} from ${sql(t.schema)}.${sql(t.table)} where true ${predicate} order by ${sql(keys)} limit 50001`.cursor(
            500,
          );
        for await (const data of stream) {
          abort.throwIfAborted();
          count += data.length;
          if (count > 50000) return unavailable("PROFILE_LIMIT");
          await assertCurrent();
          rows.push(
            ...data.map((record) => {
              const get = (column: string) => record["f" + cols.indexOf(column)];
              const values = Object.fromEntries(
                props.map((f) => {
                  const v = Object.hasOwn(t.fields, f.id) ? get(t.fields[f.id]) : null;
                  if (typeof v === "string" && v.length > 4096) return unavailable("PROFILE_LIMIT");
                  return [
                    f.id,
                    f.kind === "checkbox" && (v === "true" || v === "false") ? v === "true" : v,
                  ];
                }),
              );
              const links = Object.fromEntries(
                Object.entries(t.links).map(([k, cols]) => [k, cols.map(get)]),
              );
              return { values, links };
            }),
          );
        }
        feed.tables.push({ concept: t.concept, rows });
      }
    });
    abort.throwIfAborted();
    const current = await sourceFor(db, id, source);
    if (hash(current.config) !== hash(s.config)) return unavailable("SOURCE_CHANGED");
    return { feed, stamp: hash([s.config, tables, feed]) };
  } catch (e) {
    if (e instanceof SourceError) throw e;
    const code = (e as { code?: string })?.code;
    if (abort.aborted || code === "57014" || code === "55P03")
      return unavailable("EXTERNAL_TIMEOUT");
    return unavailable(code === "42501" ? "SCOPE_DENIED" : "SOURCE_UNAVAILABLE");
  } finally {
    abort.removeEventListener("abort", cancel);
    await client.end({ timeout: 1 });
  }
}
export async function externalSnapshot(
  db: DbInstance,
  id: string,
  m: Model,
  local: Row[],
  selection: { sources: string[]; workspace: boolean },
  signal?: AbortSignal,
) {
  if (teamScope()?.denied.length || new Set(selection.sources).size !== selection.sources.length)
    return unavailable("SCOPE_DENIED");
  const feeds: Feed[] = [],
    stamps: string[] = [];
  for (const source of selection.sources) {
    const result = await readFeed(db, id, m, source, signal);
    feeds.push(result.feed);
    stamps.push(result.stamp);
  }
  await assertCurrent();
  try {
    for (const feed of feeds) if (!feed.tables.length) return unavailable("SCOPE_DENIED");
    const merged = fuse(m, local, feeds, selection.workspace);
    return {
      ...merged,
      stamp: hash([
        selection,
        stamps,
        selection.workspace ? local.map((r) => [r.id, r.head]).sort() : [],
      ]),
    };
  } catch (e) {
    const code = e instanceof Error ? e.message : "";
    return unavailable(/^EXTERNAL_[A-Z_]+$/.test(code) ? code : "EXTERNAL_MAPPING");
  }
}
