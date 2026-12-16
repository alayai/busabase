import "server-only";
import { and, eq, gt, isNull } from "drizzle-orm";
import postgres from "postgres";
import { getContextSpaceId } from "../../context";
import { getDb } from "../../db";
import { busabaseCommits as commits, busabaseRecords as records } from "../../db/schema";
import { listBases } from "../base/logic/queries";
import { batchSize, maxRows, sameHeads } from "./batches";
import { hash, resolveProfile, unavailable } from "./connectors";
import { baseConcept, baseProp, edge, hashId, kindFor, type Proposal } from "./discovery";
import type { SourceConfig } from "./knowledge";
import { type Concept, canonical, empty, type Model, normalize, type Prop } from "./model";

export const sensitiveColumn =
  /password|secret|phone|mobile|email|token|private|credential|ssn|address|credit|passport|idcard|身份证|手机号|电话|邮箱|密码|密钥|地址|姓名|薪资/i;
type Col = {
  id: string;
  name: string;
  slug: string;
  kind: Prop["kind"];
  required: boolean;
  choices?: string[];
  sensitive: boolean;
};
type Table = {
  id: string;
  name: string;
  slug: string;
  fields: Col[];
  pk: string[];
  rows: Record<string, unknown>[];
  links: {
    target: string;
    from: string[];
    to: string[];
    label: string;
    field?: string;
    many?: boolean;
    required?: boolean;
  }[];
  local: boolean;
};
const trim = (name: string) => name.slice(0, 100);
const normal = (x: string) => normalize(x).replace(/[_ -]/g, "").replace(/s$/, "");
const counts = (values: string[]) => {
  const map = new Map<string, number>();
  for (const x of values) map.set(x, (map.get(x) ?? 0) + 1);
  return map;
};
function profile(tables: Table[], source: string, current: Model): Proposal {
  const model: Model = { concepts: [], relations: [] };
  const proposal: Proposal = {
    model,
    format: "catalog",
    loss: [],
    profiles: [],
    links: [],
    sourceMap: {},
  };
  const tableTypes = new Map<string, Concept>();
  const names = new Set<string>();
  for (const table of tables) {
    const old = table.local ? current.concepts.find((c) => c.base === table.id) : undefined;
    const id = old?.id ?? hashId(source, table.id);
    const name = names.has(normalize(table.name))
      ? trim(table.name.slice(0, 86) + " · " + id.slice(-8))
      : trim(table.name);
    names.add(normalize(name));
    const c = baseConcept(id, name);
    tableTypes.set(table.id, c);
    model.concepts.push(c);
    if (table.local) c.base = table.id;
    proposal.sourceMap![id] = table.id;
    const stats = table.fields.map((f) => {
      const col = table.rows.map((r) => r[f.slug]).filter((x) => !empty(x));
      const distinct = new Set(col.map(canonical)).size;
      const numbers = f.kind === "number" ? col.map(Number).filter(Number.isFinite) : [];
      return {
        name: f.name,
        total: table.rows.length,
        nulls: f.sensitive ? 0 : table.rows.length - col.length,
        distinct,
        duplicates: col.length - distinct,
        sensitive: f.sensitive,
        range: numbers.length ? Math.min(...numbers) + " … " + Math.max(...numbers) : undefined,
        format: f.sensitive ? "已跳过" : f.kind,
      };
    });
    const pk = table.pk.length
      ? table.pk.every((k) => table.fields.some((f) => !f.sensitive && f.slug === k))
        ? table.pk
        : []
      : table.fields
          .filter(
            (f, i) =>
              !f.sensitive &&
              stats[i].total > 0 &&
              !stats[i].nulls &&
              !stats[i].duplicates &&
              [f.slug, f.name].some((n) => /(^id$|code$|no$|编号|编码)/i.test(n)),
          )
          .slice(0, 1)
          .map((x) => x.slug);
    const bridge = new Set(table.links.map((l) => l.target)).size >= 2;
    proposal.profiles.push({ table: name, identity: pk, bridge, fields: stats });
    if (bridge) c.description = "关联明细，保留独立的行粒度和业务属性";
    for (const f of [...table.fields].sort(
      (a, b) =>
        (pk.includes(a.slug) ? pk.indexOf(a.slug) : Infinity) -
        (pk.includes(b.slug) ? pk.indexOf(b.slug) : Infinity),
    )) {
      if (f.sensitive) {
        proposal.loss.push(name + "." + f.name + " 敏感列已跳过");
        continue;
      }
      const propId =
        old?.props.find((x) => old.mapping[x.id] === f.id)?.id ?? hashId(source, table.id, f.id);
      const p = baseProp(propId, trim(f.name), f.kind, pk.includes(f.slug));
      p.required = p.key || f.required;
      p.choices = f.choices ?? [];
      c.props.push(p);
      if (table.local) c.mapping[p.id] = f.id;
      proposal.sourceMap![p.id] = table.id + "/" + f.id;
    }
    if (!pk.length) proposal.loss.push(name + " 未确定唯一键，请人工指定");
  }
  for (const t of tables) {
    const from = tableTypes.get(t.id)!;
    const links = [...t.links];
    for (const col of t.fields) {
      if (col.sensitive || links.some((l) => l.from.includes(col.slug))) continue;
      for (const other of tables) {
        if (other === t) continue;
        const slug = normal(col.slug);
        const match = other.fields.find(
          (f) =>
            !f.sensitive &&
            f.kind === col.kind &&
            ((slug === normal(f.slug) && /id$|no$|code$/.test(slug) && slug !== "id") ||
              slug === normal(other.slug) + normal(f.slug)),
        );
        if (match && links.length < 60)
          links.push({ target: other.id, from: [col.slug], to: [match.slug], label: col.name });
      }
    }
    for (const l of links) {
      const other = tables.find((a) => a.id === l.target),
        target = tableTypes.get(l.target);
      if (!other || !target) {
        proposal.loss.push(t.name + " 的关联目标未在当前范围内");
        continue;
      }
      if (
        !l.field &&
        (t.fields.some((f) => l.from.includes(f.slug) && f.sensitive) ||
          other.fields.some((f) => l.to.includes(f.slug) && f.sensitive))
      )
        continue;
      const idx = links.indexOf(l);
      const via = l.field ? "Base relation" : idx < t.links.length ? "外键" : "同名与值域";
      function keys(rows: Table["rows"], names: string[], many = false) {
        return rows.flatMap((row) => {
          const values = names.map((n) => row[n]);
          if (!values.length || values.some(empty)) return [];
          return many && Array.isArray(values[0])
            ? values[0].map((v) => canonical([v]))
            : [canonical(values)];
        });
      }
      const a = keys(t.rows, l.from, l.many),
        b = counts(keys(other.rows, l.to));
      const matched = a.filter((x) => b.get(x) === 1).length;
      const duplicates = [...b.values()].filter((n) => n > 1).length;
      const orphans = a.filter((x) => !b.has(x)).length;
      const verified = !!a.length && a.length === matched && !duplicates;
      const old = current.concepts.find((c) => c.id === from.id);
      const rid =
        (l.field
          ? current.relations.find((r) => r.from === from.id && old?.mapping[r.id] === l.field)?.id
          : null) ??
        hashId(source, t.id, other.id, ...(l.field ? [l.field] : [...l.from, ...l.to]));
      if (proposal.links.some((x) => x.id === rid)) continue;
      proposal.links.push({
        id: rid,
        from: t.name,
        to: other.name,
        via,
        keys: l.from.join("+") + " → " + l.to.join("+"),
        total: t.rows.length,
        nonNull: a.length,
        matched,
        orphans,
        duplicateTargets: duplicates,
        coverage: a.length ? matched / a.length : 0,
        verified,
        bridge: t.links.length >= 2,
      });
      if (!l.field && !verified) {
        proposal.loss.push(t.name + " → " + other.name + " 连接未通过完整性验证，未生成关系");
        continue;
      }
      const rel = edge(
        rid,
        from.id,
        target.id,
        trim(l.field ? l.label : "关联 " + target.label + " · " + l.label),
        from.label,
      );
      rel.many = !!l.many;
      rel.min = l.required ? 1 : 0;
      model.relations.push(rel);
      if (l.field) from.mapping[rid] = l.field;
      else if (t.local) proposal.loss.push(rel.label + " 仅为建议，采纳后须绑定实际 relation 列");
    }
  }
  return proposal;
}
async function baseRows(
  db: Awaited<ReturnType<typeof getDb>>,
  base: string,
  after: string,
  limit: number,
) {
  const space = getContextSpaceId();
  return db
    .select({ id: records.id, head: records.headCommitId, values: commits.payload })
    .from(records)
    .innerJoin(commits, and(eq(records.headCommitId, commits.id), eq(commits.spaceId, space)))
    .where(
      and(
        eq(records.baseId, base),
        eq(records.spaceId, space),
        isNull(records.archivedAt),
        after ? gt(records.id, after) : undefined,
      ),
    )
    .orderBy(records.id)
    .limit(limit);
}
export async function previewBase(base: string, after = "") {
  const table = (await listBases()).find((x) => x.id === base);
  if (!table) return unavailable("SCOPE_DENIED");
  const columns = table.fields
    .flatMap((f) => {
      const name = typeof f.name === "string" ? f.name : (Object.values(f.name)[0] ?? f.slug);
      return ["text", "number", "date", "checkbox", "select"].includes(f.type) &&
        !sensitiveColumn.test(f.slug + " " + name)
        ? [{ name, slug: f.slug }]
        : [];
    })
    .slice(0, 20);
  const data = await baseRows(await getDb(), base, after, 21);
  return {
    columns,
    rows: data.slice(0, 20).map((row) => ({
      id: row.id,
      values: columns.map((c) => String(row.values[c.slug] ?? "").slice(0, 160)),
    })),
    next: data.length > 20 ? data[19].id : undefined,
  };
}
export async function scanBases(ids: string[], current: Model, guard: () => Promise<void>) {
  const list = await listBases(),
    db = await getDb();
  const heads: string[][] = [];
  if (!ids.length || !ids.every((id) => list.some((b) => b.id === id)))
    return unavailable("SCOPE_DENIED");
  const tables: Table[] = [];
  let total = 0;
  for (const id of ids) {
    await guard();
    const b = list.find((x) => x.id === id)!;
    const links: Table["links"] = [];
    const fields: Col[] = [];
    for (const f of b.fields) {
      const name = typeof f.name === "string" ? f.name : (Object.values(f.name)[0] ?? f.slug);
      if (f.type === "relation" && f.options?.targetBaseId && !f.options.reverseOfFieldId) {
        links.push({
          target: f.options.targetBaseId,
          from: [f.slug],
          to: ["$record"],
          label: name,
          field: f.id,
          many: f.options.multiple !== false,
          required: f.required,
        });
      } else if (["text", "select", "number", "date", "checkbox"].includes(f.type)) {
        fields.push({
          name,
          slug: f.slug,
          id: f.id,
          kind: f.type as Prop["kind"],
          required: !!f.required,
          choices: f.options?.choices?.map((x) => x.id),
          sensitive: sensitiveColumn.test(f.slug + " " + name),
        });
      }
    }
    if (fields.length > 100 || tables.reduce((n, t) => n + t.fields.length, fields.length) > 2000)
      return unavailable("PROFILE_LIMIT");
    const safe = [
      ...fields.filter((f) => !f.sensitive).map((f) => f.slug),
      ...links.map((l) => l.from[0]),
    ];
    const rows: Table["rows"] = [];
    let after = "";
    const snapshot = new Map<string, string>();
    for (;;) {
      await guard();
      const batch = await baseRows(db, id, after, batchSize);
      total += batch.length;
      if (total > maxRows) return unavailable("PROFILE_LIMIT");
      for (const x of batch) {
        heads.push([id, x.id, x.head]);
        snapshot.set(x.id, x.head);
        rows.push({ ...Object.fromEntries(safe.map((k) => [k, x.values[k]])), $record: x.id });
      }
      if (batch.length < batchSize) break;
      after = batch[batch.length - 1].id;
    }
    if (!(await sameHeads(db, id, snapshot))) return unavailable("SOURCE_CHANGED");
    tables.push({
      id: b.id,
      name: b.name,
      slug: b.slug,
      fields,
      links,
      local: true,
      pk: [],
      rows,
    });
  }
  return { ...profile(tables, "base", current), dataDigest: hash(heads) };
}
export async function scanPostgres(
  c: Extract<SourceConfig, { kind: "postgres" }>,
  origin: string,
  current: Model,
  guard: () => Promise<void>,
) {
  const p = resolveProfile(c);
  if(p.queryTables)return unavailable("SCOPE_DENIED");
  const uri = process.env[p.credentialRef]!;
  if (!/^postgres(ql)?:\/\//.test(uri) || /^(pg_|information_schema$)/i.test(c.schema))
    return unavailable("BAD_CONFIGURATION");
  const client = postgres(uri, {
    max: 1,
    prepare: false,
    connect_timeout: 4,
    idle_timeout: 3,
    onnotice: () => {},
  });
  try {
    const tables: Table[] = [];
    await client.begin("isolation level repeatable read read only", async (transaction) => {
      // postgres.js 3.4.6 loses tagged-template overloads in Omit<Sql,...>.
      const sql = transaction as unknown as postgres.Sql;
      await sql`set local statement_timeout='5s'`;
      const [role] =
        await sql`select rolsuper,rolcreatedb,rolcreaterole,rolbypassrls, current_setting('transaction_read_only') as mode, has_schema_privilege(${c.schema},'USAGE') as readable,has_schema_privilege(${c.schema},'CREATE') as writable from pg_roles where rolname=current_user`;
      if (!role?.readable) return unavailable("SCOPE_DENIED");
      if (
        role.mode !== "on" ||
        role.rolsuper ||
        role.rolcreatedb ||
        role.rolcreaterole ||
        role.rolbypassrls ||
        role.writable
      )
        return unavailable("READ_ONLY_REQUIRED");
      const tablesInfo =
        await sql`select c.oid::text as id,c.relname as name,has_table_privilege(c.oid,'SELECT') as allowed,has_table_privilege(c.oid,'UPDATE,DELETE,INSERT,TRUNCATE,TRIGGER') or has_any_column_privilege(c.oid,'INSERT,UPDATE') as writable from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname=${c.schema} and c.relkind in ('r','p') and not c.relispartition order by c.oid limit 41`;
      if (tablesInfo.length > 40) return unavailable("PROFILE_LIMIT");
      if (!tablesInfo.length || tablesInfo.some((t) => !t.allowed))
        return unavailable("SCOPE_DENIED");
      if (tablesInfo.some((t) => t.writable)) return unavailable("READ_ONLY_REQUIRED");
      const cols =
        await sql`select a.attrelid::text as tbl,a.attnum,a.attname,format_type(a.atttypid,a.atttypmod) as type,a.attnotnull from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname=${c.schema} and a.attnum>0 and not a.attisdropped and c.relkind in ('r','p') order by a.attnum limit 2001`;
      if (cols.length > 2000) return unavailable("PROFILE_LIMIT");
      const constraints =
        await sql`select co.conrelid::text as tbl,co.contype,co.confrelid::text as target, array(select a.attname::text from unnest(co.conkey) with ordinality k(num,pos) join pg_attribute a on a.attrelid=co.conrelid and a.attnum=k.num order by k.pos) as src,array(select a.attname::text from unnest(co.confkey) with ordinality k(num,pos) join pg_attribute a on a.attrelid=co.confrelid and a.attnum=k.num order by k.pos) as dst from pg_constraint co join pg_namespace n on n.oid=co.connamespace where n.nspname=${c.schema} and co.contype in ('f','p')`;
      let total = 0;
      for (const t of tablesInfo) {
        await guard();
        const fields = cols
          .filter((x) => x.tbl === t.id)
          .map((x) => ({
            name: String(x.attname),
            slug: String(x.attname),
            id: String(x.attnum),
            kind: kindFor(x.type),
            required: !!x.attnotnull,
            sensitive: sensitiveColumn.test(x.attname),
          }));
        if (
          fields.length > 100 ||
          !fields.every((f) => /^[\p{L}_][\p{L}\p{N}_]*$/u.test(f.name)) ||
          !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(t.name) ||
          !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(c.schema)
        )
          return unavailable("PROFILE_LIMIT");
        const safe = fields.filter((f) => !f.sensitive).map((f) => f.name);
        const rows = safe.length
          ? await sql`select ${sql(safe)} from ${sql(c.schema)}.${sql(t.name)} limit 5001`
          : [];
        total += rows.length;
        if (rows.length > 5000 || total > 25000) return unavailable("PROFILE_LIMIT");
        const ck = constraints.filter((k) => k.tbl === t.id);
        tables.push({
          id: t.id,
          slug: t.name,
          name: t.name,
          fields,
          local: false,
          pk: ck.find((k) => k.contype === "p")?.src ?? [],
          rows,
          links: ck
            .filter((k) => k.contype === "f")
            .map((k) => ({ target: k.target, from: k.src, to: k.dst, label: k.src.join("+") })),
        });
      }
    });
    return profile(tables, origin, current);
  } finally {
    await client.end({ timeout: 1 });
  }
}
