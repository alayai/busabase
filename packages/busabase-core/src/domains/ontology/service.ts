import "server-only";
import { createHash } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { storage } from "openlib/storage";
import { z } from "zod";
import { getContextSpaceId, resolveActorId } from "../../context";
import { type DbInstance, getDb } from "../../db";
import {
  busabaseCommits as commits,
  busabaseNodes as nodes,
  busabaseOperations as ops,
  busabaseChangeRequests as requests,
} from "../../db/schema";
import { insertCommit } from "../../logic/commits";
import { mergeChangeRequest, reviewChangeRequest } from "../../logic/cr-lifecycle";
import { CURRENT_USER_ID, id, rootNodeIdForSpace } from "../../logic/kernel";
import {
  assertNodePermission,
  buildNodeVisibilityCondition,
  initializeNodeAcl,
} from "../../logic/node-acl";
import { ensureReady } from "../../logic/seed";
import { createBaseField } from "../base/logic/field-ops";
import { getBase, listBases } from "../base/logic/queries";
import {
  createBase,
  createChangeRequest,
  createDeleteChangeRequest,
  createUpdateChangeRequest,
} from "../base/logic/record-ops";
import { integrate } from "./integrations";
import { stripped } from "./discovery";
import { instancePage, visibleModel, workbenchRows } from "./instance-page";
import { assertOwnership, digest, fail, bindings, inspectDraft, inspectSummary, receipt } from "./merge";
import {
  changes,
  initialValue,
  type Model,
  modelSchema,
  propsOf,
  type Source,
  validate,
} from "./model";
import { queryActions, queryRequest } from "./query-service";
import { ontAssets, ontChecks, ontEvents, ontJobs, ontModels, ontVersions } from "./schema";
import { can, restrictRows, sourceAllowed, TeamError, teamMode, teamScope } from "./team";
export const input = z
  .object({
    action: z.enum([
      "list",
      "create",
      "get",
      "instance-page",
      "save",
      "check",
      "provision",
      "submit",
      "reject",
      "withdraw",
      "publish",
      "restore",
      "archive",
      "unarchive",
      "write",
      "delete",
      "file",
      "download",
      "export-draft",
      "reconcile",
    ]),
    id: z.string().default(""),
    compact:z.boolean().optional(),
    offset:z.number().int().min(0).max(1000000).optional(),
    search:z.string().max(160).optional(),
    refs:z.array(z.string().min(1).max(150)).min(1).max(200).optional(),
    depth:z.number().int().min(1).max(3).optional(),
    name: z.string().trim().max(100).default(""),
    revision: z.number().int().optional(),
    draft: modelSchema.optional(),
    confirmBreaking: z.boolean().optional(),
    message: z.string().max(500).default(""),
    version: z.number().int().optional(),
    cr: z.string().optional(),
    concept: z.string().optional(),
    row: z.string().optional(),
    head: z.string().optional(),
    values: z.record(z.string(), z.unknown()).optional(),
    data: z.string().max(7_000_000).optional(),
    asset: z.string().optional(),
    key: z.string().max(80).optional(),
  })
  .strict();
const who = () => resolveActorId(CURRENT_USER_ID);
function visibleAttachments(body: Model): Model {
  return body.attachments ? {...body, attachments: body.attachments.filter(a => sourceAllowed(a.id))} : body;
}
function requireAttachmentAccess(body: Model | undefined) {
  if (body?.attachments?.some(a => !sourceAllowed(a.id))) {
    throw new TeamError(403, "附件授权不足，无法变更或审阅整个版本");
  }
}
async function catalog(): Promise<Source[]> {
  return (await listBases()).map((b) => ({
    id: b.id,
    name: b.name,
    slug: b.slug,
    nodeId: b.nodeId,
    fields: b.fields
      .filter((f) => !f.options?.reverseOfFieldId)
      .map((f) => ({
        id: f.id,
        name: typeof f.name === "string" ? f.name : (Object.values(f.name)[0] ?? f.slug),
        slug: f.slug,
        type: f.type,
        target: f.options?.targetBaseId,
        multiple: f.options?.multiple,
        choices: f.options?.choices?.map((x) => x.id),
      })),
  }));
}
async function provision(model: Model, namespace: string, timings:Record<string,number>) {
  const start=Date.now();
  const errors = validate(model);
  if (errors.length) fail(errors[0].message);
  const m = structuredClone(model);
  const concrete = m.concepts.filter((c) => !c.abstract);
  const existingBases=concrete.some(c=>!c.base)?await listBases({fields:"links"}):[];
  timings.catalogMs=Date.now()-start;
  for (const c of concrete) {
    if (c.base) continue;
    const slug = "ont-" + namespace + "-" + c.id.replaceAll("_", "-");
    const existing = existingBases.find((b) => b.slug === slug);
    if (existing && existing.description !== "ontology/" + namespace + "/" + c.id)
      fail("表名冲突，请手动绑定");
    const b =
      existing ??
      (await createBase({
        slug,
        name: c.label,
        description: "ontology/" + namespace + "/" + c.id,
        visibility: teamMode() ? "workspace" : "private",
        fields: propsOf(m, c).map((p) => ({
          name: p.label,
          slug: p.id,
          type: p.kind,
          required: p.key || p.required,
          options:
            p.kind === "select" ? { choices: p.choices.map((id) => ({ id, name: id })) } : {},
        })),
      }));
    if (!("fields" in b)) fail("建表正在等待审批");
    c.base = b.id;
    c.strict = true;
  }
  timings.tablesMs=Date.now()-start-timings.catalogMs;
  const fieldsStart=Date.now();
  for (const c of concrete) {
    let base = await getBase(c.base);
    if (!base) fail(c.label + " 绑定的表已不可用");
    if (base.description !== "ontology/" + namespace + "/" + c.id) continue;
    for (const item of [...propsOf(m, c), ...m.relations.filter((r) => r.from === c.id)]) {
      if (c.mapping[item.id]) continue;
      if (!base.fields.some((f) => f.slug === item.id)) {
        const def =
          "kind" in item
            ? {
                type: item.kind,
                required: item.key || item.required,
                options:
                  item.kind === "select"
                    ? { choices: item.choices.map((id) => ({ id, name: id })) }
                    : {},
              }
            : {
                type: "relation" as const,
                required: item.min === 1,
                options: {
                  targetBaseId: concrete.find((t) => t.id === item.to)?.base,
                  multiple: item.many,
                },
              };
        base = await createBaseField(c.base, { slug: item.id, name: item.label, ...def });
      }
      c.mapping[item.id] =
        base.fields.find((f) => f.slug === item.id)?.id ?? fail("未找到字段 " + item.label);
    }
  }
  timings.fieldsMs=Date.now()-fieldsStart;
  return m;
}
async function versions(db: DbInstance, modelId: string) {
  return db
    .select()
    .from(ontVersions)
    .where(and(eq(ontVersions.space, getContextSpaceId()), eq(ontVersions.modelId, modelId)))
    .orderBy(desc(ontVersions.version));
}
export async function handle(raw: unknown, signal?: AbortSignal): Promise<unknown> {
  const header = z.object({ action: z.string(), id: z.string().default("") }).parse(raw);
  if (queryActions.safeParse(header.action).success) return queryRequest(raw, "web", signal);
  const q = input.shape.action.safeParse(header.action).success
      ? input.parse(raw)
      : { id: header.id, action: "integration" as const },
    space = getContextSpaceId(),
    actor = who();
  await ensureReady();
  const db = await getDb();
  if (q.action === "list") {
    const result = await db
      .select({
        id: ontModels.id,
        name: nodes.name,
        slug: nodes.slug,
        active: ontModels.active,
        pending: ontModels.pending,
        revision: ontModels.revision,
        archived: nodes.archivedAt,
      })
      .from(ontModels)
      .innerJoin(nodes, eq(nodes.id, ontModels.id))
      .where(
        and(
          eq(ontModels.space, space),
          eq(nodes.spaceId, space),
          isNull(nodes.deletedAt),
          buildNodeVisibilityCondition(db),
        ),
      )
      .orderBy(desc(ontModels.createdAt));
    const account = teamScope();
    if (account) {
      const elevated = account.roles.some((r) => ["modeler", "reviewer", "source"].includes(r));
      return {
        models: result
          .filter((x) => can(account.models, x.id) && (elevated || (x.active && !x.archived)))
          .map((x) => (elevated ? x : { ...x, pending: null, revision: 0 })),
        sources:
          elevated && account.models.includes("*") && !account.denied.length ? await catalog() : [],
      };
    }
    return { models: result, sources: await catalog() };
  }
  if (q.action === "create") {
    if (!q.name) fail("请输入本体名称");
    const nid = id("nod"),
      namespace = "m" + crypto.randomUUID().slice(0, 8),
      parent = rootNodeIdForSpace(space);
    await assertNodePermission(parent, "write");
    await db.transaction(async (tx) => {
      await tx.insert(nodes).values({
        id: nid,
        spaceId: space,
        parentId: parent,
        type: "ontology",
        slug: namespace,
        name: q.name,
        createdBy: actor,
        metadata: { visibility: teamMode() ? "workspace" : "private" },
      });
      await initializeNodeAcl(tx as unknown as DbInstance, space, nid, parent, actor);
      await tx
        .insert(ontModels)
        .values({ space, id: nid, namespace, draft: q.draft ?? { concepts: [], relations: [] } });
    });
    return { id: nid, namespace };
  }
  const scope = and(eq(ontModels.space, space), eq(ontModels.id, q.id));
  const [item] = await db
    .select({ model: ontModels, node: nodes })
    .from(ontModels)
    .innerJoin(nodes, eq(nodes.id, ontModels.id))
    .where(and(scope, eq(nodes.spaceId, space), isNull(nodes.deletedAt)));
  if (!item || (item.node.archivedAt && q.action !== "unarchive")) fail("本体不存在或已归档");
  const { model, node } = item;
  await assertNodePermission(
    q.id,
    teamMode() && ["get", "instance-page", "download", "export-model","export-draft"].includes(header.action) ? "read" : "write",
  );
  if (q.action === "integration") {
    // Queue writes and archive serialize on the same model. A request which
    // began before archive cannot create or requeue work after its cancellation.
    if (["wk-sync-schedule","wk-sync-tick","ai-queue","extract-run","wk-sync-start","ai-retry","job-retry","wk-sync-retry"].includes(header.action)) {
      return db.transaction(async tx => {
        const [fresh] = await tx.select({id:ontModels.id}).from(ontModels)
          .where(and(scope,eq(ontModels.revision,model.revision))).for("share");
        if(!fresh) fail("任务所属本体已变化，请刷新");
        return integrate(tx as unknown as DbInstance, model, actor, raw, signal);
      });
    }
    return integrate(db, model, actor, raw, signal);
  }
  if(q.action==="instance-page")return instancePage(db,q);
  const current = () => {
    if (q.revision !== model.revision) fail("草稿已更新，请刷新后比较。未覆盖其他修改。");
  };
  if (q.action === "export-draft") {
    const account = teamScope();
    if (teamMode() && (!account?.roles.includes("export") ||
        !account.roles.some(r => r === "modeler" || r === "reviewer"))) throw new TeamError();
    const body = q.draft ?? model.draft;
    return {data: JSON.stringify(stripped(body), null, 2)};
  }
  if (["save","provision","submit","publish","restore","check","unarchive"].includes(q.action)) {
    requireAttachmentAccess(model.draft);
    requireAttachmentAccess(q.draft);
    if (["submit","publish","unarchive"].includes(q.action) && model.active)
      requireAttachmentAccess((await versions(db,q.id)).find(v=>v.version===model.active)?.body);
  }
  if (q.action === "get") {
    const history = await versions(db, q.id);
    const [pending] = model.pending
      ? await db
          .select({ id: requests.id, status: requests.status, message: commits.message })
          .from(requests)
          .innerJoin(ops, eq(ops.changeRequestId, requests.id))
          .innerJoin(commits, eq(ops.headCommitId, commits.id))
          .where(and(eq(requests.id, model.pending), eq(requests.spaceId, space)))
      : [];
    const active = history.find((v) => v.version === model.active);
    const account = teamScope();
    if (
      account &&
      (!account.roles.some((r) => ["modeler", "reviewer"].includes(r)) || account.denied.length)
    ) {
      const sourceOnly =
        account.roles.includes("source") &&
        !account.roles.some((r) => ["reader", "record", "modeler", "reviewer"].includes(r));
      if (!active && !sourceOnly) fail("没有可见的发布版");
      const body = visibleModel(structuredClone(
        !sourceOnly && active ? active.body : ({ concepts: [], relations: [] } as Model),
      ));
      const live =
        active && !sourceOnly ? await workbenchRows(db, active.body,q.compact) : { rows: [], issues: [] };
      const denied = new Set(account.denied);
      const blocked = new Set(
        body.concepts
          .filter((c) => denied.has(c.id) || c.props.some((p) => p.key && denied.has(p.id)))
          .map((c) => c.id),
      );
      body.concepts = body.concepts
        .filter((c) => !blocked.has(c.id))
        .map((c) => ({
          ...c,
          base: "",
          mapping: {},
          props: c.props.filter((p) => !denied.has(p.id)),
        }));
      body.relations = body.relations.filter(
        (r) => !denied.has(r.id) && !blocked.has(r.from) && !blocked.has(r.to),
      );
      body.attachments = body.attachments?.filter((a) => sourceAllowed(a.id));
      const visible = restrictRows(
        body,
        live.rows.filter((r) => body.concepts.some(c=>c.id===r.concept)),
      );
      return {
        model: { ...model, pending: null, revision: 0, restoredFrom: null, draft: body },
        name: node.name,
        history:
          active && !sourceOnly ? [{ ...active, body, message: "", cr: "", reviewer: "" }] : [],
        pending: null,
        sources: [],
        live: {
          rows: visible,
          ...("counts" in live?{counts:live.counts}:{}),
          issues: live.issues.length
            ? [{ at: "", code: "RESTRICTED", message: "数据需要复核" }]
            : [],
        },
        assets: body.attachments?.map((a) => ({ ...a, state: "ready", size: 0 })) ?? [],
        checks: [],
        events: [],
        decisions: [],
        draftDigest: "",
        activeDigest: "",
      };
    }
    const live = active ? await workbenchRows(db, active.body,q.compact) : { rows: [], issues: [] };
    const assets = await db
      .select({
        id: ontAssets.id,
        name: ontAssets.name,
        size: ontAssets.size,
        sha: ontAssets.sha,
        state: ontAssets.state,
      })
      .from(ontAssets)
      .where(and(eq(ontAssets.space, space), eq(ontAssets.modelId, q.id)));
    const checks = await db
      .select()
      .from(ontChecks)
      .where(and(eq(ontChecks.modelId, q.id), eq(ontChecks.space, space)))
      .orderBy(desc(ontChecks.createdAt))
      .limit(8);
    const events = await db
      .select()
      .from(ontEvents)
      .where(and(eq(ontEvents.modelId, q.id), eq(ontEvents.space, space)));
    const decisions = await db
      .select({ status: requests.status, reason: requests.rejectedReason, cr: requests.id,
        actor:sql<string|null>`${requests.sourceMeta}->>'ontologyDecisionBy'`,
        submittedBy:requests.submittedBy,updatedAt:requests.updatedAt })
      .from(requests)
      .where(and(eq(requests.nodeId, q.id), eq(requests.spaceId, space),sql`${requests.reviewPolicySnapshot}->>'ontology'='true'`))
      .orderBy(desc(requests.createdAt))
      .limit(50);
    return {
      model: {...model, draft:visibleAttachments(model.draft)},
      name: node.name,
      history: history.map(v=>({...v, body:visibleAttachments(v.body)})),
      pending,
      sources: account && !account.models.includes("*") ? [] : await catalog(),
      live,
      assets: assets.filter((a) => sourceAllowed(a.id)),
      checks: account && !account.sources.includes("*")
        ? checks.map(c=>({...c,issues:c.issues.filter(i=>i.at!=="attachments")})) : checks,
      events,
      decisions,
      draftDigest: digest(model.draft),
      activeDigest: active ? digest(active.body) : null,
    };
  }
  if (q.action === "download" || q.action === "file" || q.action === "reconcile") {
    const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
    if (q.action === "reconcile") {
      const [asset] = await db
        .select()
        .from(ontAssets)
        .where(
          and(
            eq(ontAssets.space, space),
            eq(ontAssets.modelId, q.id),
            eq(ontAssets.id, q.asset ?? ""),
          ),
        );
      if (!asset) fail("没有对应的文件记录");
      const metadata = await storage.getObjectMetadata(asset.key);
      if (!metadata) fail("未找到对象，请重新上传原文件");
      const bytes = await storage.getObject(asset.key);
      if (bytes.length !== asset.size || sha(bytes) !== asset.sha)
        fail("对象摘要不符，不能确认此文件");
      await db.update(ontAssets).set({ state: "ready" }).where(eq(ontAssets.id, asset.id));
      return { id: asset.id };
    }
    if (q.action === "file") {
      const bytes = Buffer.from(q.data ?? "", "base64");
      if (!bytes.length || bytes.length > 5 * 1024 * 1024 || !q.name)
        fail("请上传 1 B 到 5 MiB 的附件");
      const hash = sha(bytes);
      const [asset] = await db
        .insert(ontAssets)
        .values({
          id: id("asset"),
          space,
          modelId: q.id,
          key: "spaces/" + space + "/ontology/" + q.id + "/" + hash,
          name: q.name,
          size: bytes.length,
          sha: hash,
        })
        .onConflictDoUpdate({ target: ontAssets.key, set: { sha: hash } })
        .returning();
      if (asset.state === "ready") return { id: asset.id };
      await storage.uploadFileToKey(bytes, asset.key, "application/octet-stream");
      if (sha(await storage.getObject(asset.key)) !== asset.sha) fail("读取文件摘要不一致，请重试");
      await db.update(ontAssets).set({ state: "ready" }).where(eq(ontAssets.id, asset.id));
      return { id: asset.id };
    }
    const [asset] = await db
      .select()
      .from(ontAssets)
      .where(
        and(
          eq(ontAssets.space, space),
          eq(ontAssets.modelId, q.id),
          eq(ontAssets.id, q.asset ?? ""),
          eq(ontAssets.state, "ready"),
        ),
      );
    if (!asset) fail("文件未就绪");
    const bytes = await storage.getObject(asset.key);
    if (sha(bytes) !== asset.sha) fail("文件完整性检查失败");
    return { name: asset.name, data: bytes.toString("base64") };
  }
  if (q.action === "write" || q.action === "delete") {
    if (!model.active || model.active !== q.version) fail("请选择当前发布版本");
    const active = (await versions(db, q.id)).find((v) => v.version === q.version)?.body;
    if (!active) fail("发布版本已改变");
    const c = active.concepts.find((c) => c.id === q.concept && !c.abstract);
    if (!c?.base) fail("请先绑定业务表");
    const { issues } = await bindings(db, active);
    if (issues.some((e) => e.code === "BINDING_DRIFT")) fail("表结构已变化，请先修订映射");
    const base = await getBase(c.base);
    if (!base) fail("原表已归档");
    const row=q.row?(await instancePage(db,{id:q.id,version:q.version,refs:[q.row]})).rows.find(r=>r.concept===c.id):undefined;
    if (q.row && (!row || row.head !== q.head)) fail("记录已经变化，请刷新");
    const next = { ...row?.values, ...q.values };
    const payload: Record<string, unknown> = {};
    for (const el of [...propsOf(active, c), ...active.relations.filter((r) => r.from === c.id)]) {
      if (next[el.id] === undefined && "kind" in el) next[el.id] = initialValue(el);
      const field = base.fields.find((f) => f.id === c.mapping[el.id]);
      if (!field) fail("字段绑定失效");
      if (next[el.id] !== undefined) payload[field.slug] = next[el.id];
    }
    const mutationId=q.row??"new";
    const {issues:errors}=await inspectSummary(db,q.id,active,true,false,{id:mutationId,
      next:q.action==="write"?{id:mutationId,head:"",concept:c.id,values:next}:undefined});
    if (errors.length) fail(errors[0].message);
    const message = "业务本体 · " + node.name + " · " + c.label;
    if (q.action === "delete") {
      if (!row) fail("记录不存在");
      return createDeleteChangeRequest(row.id, {
        submittedBy: actor,
        deleteMode: "archive",
        message,
        autoMerge: true,
      });
    }
    return row
      ? createUpdateChangeRequest(row.id, {
          fields: payload,
          author: actor,
          message,
          baseCommitId: row.head,
          autoMerge: true,
        })
      : createChangeRequest(c.base, {
          fields: payload,
          submittedBy: actor,
          message,
          autoMerge: true,
          idempotencyKey: q.key,
        });
  }
  if (q.action === "check") {
    const draft = q.draft ?? model.draft;
    const result = await inspectDraft(db, q.id, draft,false,q.compact?"sample":"all");
    const entry = await receipt(db, q.id, model.revision, draft, "preview", result);
    if(q.compact && result.rows.length>200){
      const sampled=new Map<string,number>();
      const rows=result.rows.filter(r=>{
        const n=sampled.get(r.concept)??0;
        if(n>=5)return false;
        sampled.set(r.concept,n+1);
        return true;
      });
      return {issues:result.issues.slice(0,100),rows,check:entry,issueCount:result.issues.length};
    }
    return { ...result, check: entry };
  }
  current();
  if (q.action === "publish") {
    if (!model.pending || model.pending !== q.cr) fail("审阅版本已改变");
    const [cr] = await db.select().from(requests).where(eq(requests.id, model.pending));
    if (cr.status === "in_review" || cr.status === "changes_requested")
      await reviewChangeRequest(model.pending, {
        verdict: "approved",
        reason: q.message || "本机明确复核",
      });
    else if (cr.status !== "approved") fail("当前状态不允许发布");
    await mergeChangeRequest(model.pending);
    return { version: model.active + 1 };
  }
  if (q.action === "reject" || q.action === "withdraw") {
    if (!model.pending || model.pending !== q.cr) fail("无对应待审请求");
    const cr = model.pending;
    await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(requests)
        .set({
          status: q.action === "reject" ? "rejected" : "abandoned",
          rejectedReason: q.message?.trim() || (q.action==="reject"?"退回修改":"撤回修改"),
          sourceMeta:sql`${requests.sourceMeta} || jsonb_build_object('ontologyDecisionBy',${actor}::text)`,
          reviewedAt:q.action==="reject"?new Date():null,
          updatedAt: new Date(),
        })
        .where(and(eq(requests.id, cr), eq(requests.nodeId, q.id), eq(requests.spaceId, space)))
        .returning();
      const [result] = await tx
        .update(ontModels)
        .set({ pending: null, revision: model.revision + 1 })
        .where(and(scope, eq(ontModels.pending, cr), eq(ontModels.revision, model.revision)))
        .returning();
      if (!updated || !result) fail("审批状态已变更");
    });
    return { ok: true };
  }
  if (q.action === "submit" && model.pending) return { cr: model.pending };
  if (model.pending) fail("本体正在审阅，请先撤回");
  if (q.action === "archive" || q.action === "unarchive") {
    await db.transaction(async (tx) => {
      if (q.action === "unarchive" && model.active) {
        const handle = tx as unknown as DbInstance;
        const active = (await versions(handle, q.id))[0];
        await assertOwnership(handle, active.body, q.id);
        const { issues } = await inspectDraft(handle, q.id, active.body, true);
        if (issues.length) fail("恢复前需修复原表 · " + issues[0].message);
      }
      const [m] = await tx
        .update(ontModels)
        .set({ revision: model.revision + 1 })
        .where(and(scope, isNull(ontModels.pending), eq(ontModels.revision, model.revision)))
        .returning();
      if (!m) fail("版本冲突");
      if (q.action === "archive") {
        await tx.update(ontJobs)
          .set({state:"cancelled", lease:null, until:null, updatedAt:new Date(),
            input:sql`${ontJobs.input}-'sealed'`})
          .where(and(eq(ontJobs.space,space),eq(ontJobs.modelId,q.id),
            inArray(ontJobs.state,["queued","running","failed"])));
      }
      await tx
        .update(nodes)
        .set({ archivedAt: q.action === "archive" ? new Date() : null })
        .where(eq(nodes.id, q.id));
    });
    return { ok: true };
  }
  if (q.action === "submit") {
    const result = await inspectDraft(db, q.id, model.draft);
    const check = await receipt(db, q.id, model.revision, model.draft, "submission", result);
    if (result.issues.length) fail(result.issues[0].message);
    const previous = (await versions(db, q.id)).find((v) => v.version === model.active);
    const diff = changes(previous?.body ?? { concepts: [], relations: [] }, model.draft);
    if (
      previous &&
      diff.some((x) => x.impact === "破坏") &&
      !q.confirmBreaking &&
      !model.restoredFrom
    )
      fail("存在破坏性变更，请确认影响和迁移方案后重新提交");
    const summary = diff.map((x) => ({
      id: x.id,
      label: x.label ?? x.id,
      impact: x.impact,
      kind: !x.prev ? "新增" : !x.next ? "移除" : "修改",
    }));
    const cr = id("crq"),
      operation = id("opr"),
      commit = id("cmt");
    await db.transaction(async (tx) => {
      const target = { spaceId: space, nodeId: q.id, targetType: "node" as const };
      await tx.insert(requests).values({
        ...target,
        id: cr,
        submittedBy: actor,
        reviewPolicySnapshot: {
          kind: "single",
          requiredApprovals: 1,
          ontology: true,
          check: check.id,
        },
      });
      await insertCommit(tx as unknown as DbInstance, {
        ...target,
        id: commit,
        operation: "ontology_publish",
        operationId: operation,
        author: actor,
        message: q.message || "提交 " + node.name,
        payload: {
          summary,
          model: model.draft,
          revision: model.revision,
          parent: model.active,
          digest: digest(model.draft),
          restoredFrom: model.restoredFrom,
        },
      });
      await tx.insert(ops).values({
        ...target,
        id: operation,
        changeRequestId: cr,
        operation: "ontology_publish",
        headCommitId: commit,
      });
      const [updated] = await tx
        .update(ontModels)
        .set({ pending: cr })
        .where(and(scope, eq(ontModels.revision, model.revision), isNull(ontModels.pending)))
        .returning();
      if (!updated) fail("已提交或草稿已更新");
    });
    return { cr };
  }
  const restore =
    q.action === "restore" ? (await versions(db, q.id)).find((v) => v.version === q.version) : null;
  if (!["save", "restore", "provision"].includes(q.action)) fail("无效操作");
  const timings:Record<string,number>={};
  const draft =
    q.action === "provision"
      ? await provision(model.draft, model.namespace,timings)
      : q.action === "restore"
        ? restore?.body
        : q.draft;
  if (!draft) fail("缺少草稿或版本");
  requireAttachmentAccess(draft);
  const [saved] = await db
    .update(ontModels)
    .set({
      draft,
      revision: model.revision + 1,
      restoredFrom: restore?.version ?? model.restoredFrom,
    })
    .where(and(scope, eq(ontModels.revision, model.revision), isNull(ontModels.pending)))
    .returning();
  if (!saved) fail("草稿已修改，请刷新");
  return q.action==="provision"?{...saved,timings}:saved;
}
