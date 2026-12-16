import "server-only";
import { createHash } from "node:crypto";
import { ORPCError } from "@orpc/server";
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { getContextSpaceId } from "../../context";
import type { DbInstance } from "../../db";
import {
  busabaseBases as bases,
  busabaseCommits as commits,
  busabaseBaseFields as fields,
  busabaseNodes as nodes,
  busabaseOperations as ops,
  busabaseRecords as records,
  busabaseReviews as reviews,
} from "../../db/schema";
import { assertNodePermission, assertNodeVisible } from "../../logic/node-acl";
import { batchSize, maxRows, sameHeads } from "./batches";
import {validateIndexed,type Validation} from "./validation-index";
import {
  canonical,
  checkRows,
  type Issue,
  type Model,
  modelSchema,
  propsOf,
  type Row,
  semantics,
  validate,
} from "./model";
import { ontAssets, ontChecks, ontEvents, ontModels, ontVersions } from "./schema";

export function fail(message: string): never {
  throw new ORPCError("CONFLICT", { message });
}
export function digest(m: Model) {
  return createHash("sha256").update(semantics(m)).digest("hex");
}
export async function receipt(
  db: DbInstance,
  modelId: string,
  revision: number,
  model: Model,
  kind: string,
  result: Validation,
) {
  const counts: Record<string, number> = result.validation?.counts??{};
  if(!result.validation)for (const row of result.rows) counts[row.concept] = (counts[row.concept] ?? 0) + 1;
  const sourceDigest = result.validation?.stamp??createHash("sha256")
    .update(canonical(result.rows.map((r) => [r.id, r.head]).sort()))
    .digest("hex");
  const entry = {
    id: crypto.randomUUID(),
    space: getContextSpaceId(),
    modelId,
    revision,
    kind,
    digest: digest(model),
    sourceDigest,
    counts,
    issues: result.issues.slice(0, 100),
  };
  await db.insert(ontChecks).values(entry);
  return entry;
}
// Keep the entire dependency check inside the publication transaction. The
// ready state is committed only after RustFS byte-for-byte verification.
export async function inspectSummary(db:DbInstance,modelId:string,m:Model,authorize=true,sample=false,mutation?:{id:string;next?:Row}):Promise<Validation>{
  const {issues,plans}=await bindings(db,m,authorize);
  const full=(client:DbInstance)=>inspect(client,m,authorize);
  if(issues.length)return full(db);
  return validateIndexed(db,modelId,m,plans,sample,full,mutation);
}
export async function inspectDraft(db: DbInstance, modelId: string, m: Model, lock = false,mode:"all"|"sample"|"summary"="summary") {
  const result:Validation = mode==="all"?await inspect(db,m):await inspectSummary(db,modelId,m,true,mode==="sample");
  if (!m.attachments?.length) return result;
  const query = db
    .select({ id: ontAssets.id, name: ontAssets.name, sha: ontAssets.sha, state: ontAssets.state })
    .from(ontAssets)
    .where(
      and(
        eq(ontAssets.modelId, modelId),
        eq(ontAssets.space, getContextSpaceId()),
        inArray(
          ontAssets.id,
          m.attachments.map((a) => a.id),
        ),
      ),
    );
  const refs = lock ? await query.for("share") : await query;
  for (const a of m.attachments) {
    const row = refs.find((x) => x.id === a.id);
    if (row?.state !== "ready" || row.name !== a.name || row.sha !== a.sha)
      result.issues.push({
        at: "attachments",
        code: "ASSET_NOT_READY",
        message: a.name + " · 附件未就绪或引用不匹配，请重新核对",
      });
  }
  return result;
}
export async function bindings(db: DbInstance, m: Model, authorize = true) {
  const issues: Issue[] = validate(m),
    plans: { c: Model["concepts"][number]; map: Record<string, string> }[] = [];
  const space = getContextSpaceId();
  const types = m.concepts.filter((c) => !c.abstract);
  const ids = types.map((c) => c.base).filter(Boolean);
  if (!ids.length) return { issues, plans };
  if (new Set(ids).size !== ids.length)
    issues.push({ at: "", code: "DUPLICATE_BASE", message: "每个对象需绑定不同的主表" });
  const sources = await db
    .select()
    .from(bases)
    .where(
      and(
        eq(bases.spaceId, space),
        inArray(bases.id, ids),
        isNull(bases.archivedAt),
        isNull(bases.deletedAt),
      ),
    );
  const defs = await db
    .select()
    .from(fields)
    .where(and(eq(fields.spaceId, space), inArray(fields.baseId, ids), isNull(fields.deletedAt)));
  for (const c of types) {
    const source = sources.find((b) => b.id === c.base);
    const error = (detail: string) =>
      issues.push({ at: c.id, code: "BINDING_DRIFT", message: c.label + " · " + detail });
    if (!source) {
      error("未绑定或原表已归档");
      continue;
    }
    if (authorize) await assertNodeVisible(source.nodeId, undefined, db);
    const map: Record<string, string> = {};
    const items = [...propsOf(m, c), ...m.relations.filter((r) => r.from === c.id)];
    for (const item of items) {
      const field = defs.find((f) => f.baseId === c.base && f.id === c.mapping[item.id]);
      if (!field || Object.values(map).includes(field.slug)) {
        error(item.label + " 缺少有效映射或列被重复使用");
        continue;
      }
      if ("kind" in item) {
        if (
          field.type !== item.kind ||
          (item.kind === "select" &&
            item.choices.some((v) => !field.options?.choices?.some((o) => o.id === v)))
        )
          error(item.label + " 字段类型或枚举已变化");
      } else if (
        field.type !== "relation" ||
        field.options?.reverseOfFieldId ||
        field.options?.targetBaseId !== types.find((x) => x.id === item.to)?.base ||
        (field.options?.multiple !== false) !== item.many
      )
        error(item.label + " 关系指向或基数不匹配");
      map[item.id] = field.slug;
    }
    if (issues.some((i) => i.code === "BINDING_DRIFT" && i.at === c.id)) continue;
    plans.push({ c, map });
  }
  return { issues, plans };
}
export async function inspect(db: DbInstance, m: Model, authorize = true) {
  const { issues, plans } = await bindings(db, m, authorize);
  const rows: Row[] = [];
  const space = getContextSpaceId();
  for (const { c, map } of plans) {
    let after = "";
    const ordered: { created: string; row: Row }[] = [];
    for (;;) {
      const data = await db
        .select({
          id: records.id,
          created: sql<string>`${records.createdAt}::text`,
          head: records.headCommitId,
          cr: ops.changeRequestId,
          values: commits.payload,
        })
        .from(records)
        .innerJoin(commits, and(eq(records.headCommitId, commits.id), eq(commits.spaceId, space)))
        .leftJoin(ops, and(eq(ops.id, commits.operationId), eq(ops.spaceId, space)))
        .where(
          and(
            eq(records.baseId, c.base),
            eq(records.spaceId, space),
            isNull(records.archivedAt),
            after ? gt(records.id, after) : undefined,
          ),
        )
        .orderBy(records.id)
        .limit(batchSize);
      if (ordered.length + data.length > maxRows) fail("单表超过 25000 行校验上限，已停止校验");
      for (const { created, ...row } of data)
        ordered.push({
          created,
          row: {
            ...row,
            concept: c.id,
            values: Object.fromEntries(
              Object.entries(map).map(([id, key]) => [id, row.values[key] ?? null]),
            ),
          },
        });
      if (data.length < batchSize) break;
      after = data[data.length - 1].id;
    }
    if (
      ordered.length >= batchSize &&
      !(await sameHeads(db, c.base, new Map(ordered.map(({ row }) => [row.id, row.head]))))
    )
      fail("校验期间数据发生变更，请重新校验");
    ordered.sort((a, b) => (a.created < b.created ? -1 : a.created > b.created ? 1 : 0));
    for (const item of ordered) rows.push(item.row);
  }
  issues.push(...checkRows(m, rows));
  return { issues, rows };
}
export async function bindingLock(db: DbInstance, ids: string[]) {
  // A single lock per local space also serializes concurrent changes to opposite ends of a link.
  if (ids.some(Boolean))
    await db.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${"ontology:" + getContextSpaceId()},0))`,
    );
}
export async function enforceBindings(db: DbInstance, baseId: string | null) {
  if (!baseId || process.env.PG_DATABASE_URL?.startsWith("pglite:")) return;
  const space = getContextSpaceId();
  await bindingLock(db, [baseId]);
  const list = await db
    .select({ body: ontVersions.body,id:ontModels.id })
    .from(ontVersions)
    .innerJoin(
      ontModels,
      and(eq(ontModels.id, ontVersions.modelId), eq(ontModels.active, ontVersions.version)),
    )
    .innerJoin(
      nodes,
      and(eq(nodes.id, ontModels.id), isNull(nodes.archivedAt), isNull(nodes.deletedAt)),
    )
    .where(eq(ontModels.space, space));
  for (const { body,id } of list) {
    const subject = body.concepts.find((c) => c.base === baseId);
    if (!subject) continue;
    const affected = new Set([
      ...(subject.strict ? [subject.id] : []),
      ...body.relations
        .filter(
          (r) => r.to === subject.id && body.concepts.some((c) => c.id === r.from && c.strict),
        )
        .map((r) => r.from),
    ]);
    if (!affected.size) continue;
    const { issues } = await inspectSummary(db,id,body,false);
    const issue = issues.find((i) => affected.has(i.at) ||
      (i.at === subject.id && i.code === "BINDING_DRIFT"));
    if (issue)
      throw new ORPCError("CONFLICT", {
        message: "本体强约束 · " + issue.message,
        data: { reason: "ontology_constraint", code: issue.code },
      });
  }
}
export async function mergeOntology(
  db: DbInstance,
  op: typeof ops.$inferSelect,
  commit: typeof commits.$inferSelect,
) {
  const space = getContextSpaceId();
  const [item] = await db
    .select()
    .from(ontModels)
    .where(and(eq(ontModels.id, op.nodeId ?? ""), eq(ontModels.space, space)))
    .for("update");
  const [vote] = await db
    .select()
    .from(reviews)
    .where(
      and(
        eq(reviews.changeRequestId, op.changeRequestId),
        eq(reviews.spaceId, space),
        eq(reviews.verdict, "approved"),
      ),
    );
  const [node] = await db
    .select()
    .from(nodes)
    .where(
      and(
        eq(nodes.id, op.nodeId ?? ""),
        eq(nodes.spaceId, space),
        eq(nodes.type, "ontology"),
        isNull(nodes.archivedAt),
        isNull(nodes.deletedAt),
      ),
    );
  if (
    !item ||
    !node ||
    !vote ||
    vote.reviewerId === "system:auto-merge" ||
    (process.env.ONTOLOGY_TEAM === "1" && vote.reviewerId === commit.author) ||
    vote.visibleOperationHeads[op.id] !== commit.id ||
    item.pending !== op.changeRequestId
  )
    fail("审阅已失效，请重新提交");
  await assertNodePermission(node.id, "write", undefined, db);
  const p = commit.payload;
  const model = modelSchema.parse(p.model);
  const hash = digest(model);
  if (
    p.parent !== item.active ||
    p.revision !== item.revision ||
    p.digest !== hash ||
    digest(item.draft) !== hash
  )
    fail("草稿或发布基线发生变化");
  await assertOwnership(db, model, item.id);
  const result = await inspectDraft(db, item.id, model, true);
  if (result.issues.length) fail(result.issues[0].message);
  const check = await receipt(db, item.id, item.revision, model, "publication", result);
  const version = item.active + 1;
  await db.insert(ontVersions).values({
    modelId: item.id,
    space,
    version,
    cr: op.changeRequestId,
    body: model,
    digest: hash,
    restoredFrom: item.restoredFrom,
    reviewer: vote.reviewerId,
    message: commit.message,
  });
  await db.insert(ontEvents).values({
    cr: op.changeRequestId,
    space,
    modelId: item.id,
    version,
    receipt: check.id,
    event: "ontology.published",
  });
  await db
    .update(ontModels)
    .set({ active: version, revision: item.revision + 1, pending: null, restoredFrom: null })
    .where(eq(ontModels.id, item.id));
}

export async function assertOwnership(db: DbInstance, model: Model, ownerId: string) {
  const space = getContextSpaceId();
  await bindingLock(
    db,
    model.concepts.map((c) => c.base),
  );
  const strict = model.concepts.filter((c) => c.strict && c.base);
  if (strict.length) {
    const other = await db
      .select({ id: ontModels.id, body: ontVersions.body })
      .from(ontVersions)
      .innerJoin(
        ontModels,
        and(eq(ontModels.id, ontVersions.modelId), eq(ontModels.active, ontVersions.version)),
      )
      .innerJoin(
        nodes,
        and(eq(nodes.id, ontModels.id), isNull(nodes.archivedAt), isNull(nodes.deletedAt)),
      )
      .where(eq(ontModels.space, space));
    for (const c of strict) {
      const [base] = await db
        .select()
        .from(bases)
        .where(and(eq(bases.id, c.base), eq(bases.spaceId, space)));
      if (!base) fail("强约束来源不可用");
      await assertNodePermission(base.nodeId, "write", undefined, db);
      if (
        other.some(
          (m) => m.id !== ownerId && m.body.concepts.some((t) => t.base === c.base && t.strict),
        )
      )
        fail(c.label + " 已有强约束所有者，请改用监测模式");
    }
  }
}
