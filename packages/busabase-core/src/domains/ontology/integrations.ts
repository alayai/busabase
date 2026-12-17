import "server-only";
import {lockCurrentGrant,sourceAllowed,teamMode,teamScope} from "./team"
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { evidenceWindow, generate, localModel } from "./ai";
import { references, requiredReviews } from "./ai-evidence";
import {incompleteIdentity} from "./ai-grounding";
import { changesSinceApproval,duplicateHints } from "./ai-analysis";
import { enqueue,modelTask,modelTasks,type JobLease } from "./ai-jobs";
import { storage } from "openlib/storage";
import { z } from "zod";
import type { DbInstance } from "../../db";
import { busabaseNodes as nodes, busabaseChangeRequests as requests, busabaseOperations as operations, busabaseCommits as commits } from "../../db/schema";
import { mergeChangeRequest, reviewChangeRequest } from "../../logic/cr-lifecycle";
import { assertNodePermission, buildNodeVisibilityCondition } from "../../logic/node-acl";
import { createDoc } from "../doc/handlers";
import { decide, sourceFor, visibleEvidence } from "./assertions";
import { previewBase, scanBases, scanPostgres } from "./catalog";
import { catalogAccess, connectionInput, openConnection, sealConnection } from "./connection-secret";
import {
  autoDatabases,
  autoProfile,
  configured,
  directSource,
  hash,
  probeKnowledge,
  verifyKnowledgeAccess,
  readSegment,
  registry,
  remoteModel,
  resolveProfile,
  SourceError,
  signature,
  unavailable,
} from "./connectors";
import { applySelection, compareModels, type Proposal, portable, readModel } from "./discovery";
import { listJobs, type Owner, runJob, startExtraction } from "./extraction";
import { sourceInput, templateSchema } from "./knowledge";
import {wkId} from "./weknora-browser";
import {syncDocuments} from "./wk-sync";
import {schedule} from "./schedule";
import {modelProfile,profilesAI} from "./inference";
import {assess,reuseCorrections,qualityKeys,evaluateQuality} from "./quality";
import {reviewImpact} from "./wk-review";
import {browseWk} from "./connectors";
import { fail } from "./merge";
import { type Model, modelSchema, validate } from "./model";
import {
  ontCandidates,
  ontCatalogs,
  ontImports,
  ontJobs,
  ontModels,
  ontSources,
  ontVersions,
} from "./schema";

const id = z.string().trim().min(1).max(150);
const windowInput = z.strictObject({
  source:id,document:id.optional(),chunk:id.optional(),
  start:z.number().int().min(0).max(180000).default(0),
  fingerprint:z.string().length(64).optional(),
});
const action = z.enum([
  "wk-sync-schedule","wk-sync-clock","wk-sync-tick","pg-controls","pg-grant",
  "wk-sync-start","wk-sync-step","wk-sync-status","wk-sync-retry","wk-sync-cancel",
  "wk-sync-impact","wk-sync-apply",
  "wk-documents","wk-chunks","wk-preview",
  "ai-recheck",
  "ai-queue","ai-step","ai-jobs","ai-result","ai-retry","ai-cancel",
  "ai-context",
  "base-page",
  "ai-preview",
  "ai-history",
  "sources",
  "source-add",
  "source-connect",
  "auto-databases",
  "auto-connect",
  "source-probe",
  "source-toggle",
  "doc-create",
  "extract-preview",
  "extract-run",
  "job-step",
  "job-cancel",
  "job-retry",
  "candidates",
  "candidate-decide",
  "candidate-approve",
  "catalog-scan",
  "import-preview",
  "import-cancel",
  "import-apply",
  "export-model",
]);
const params = z
  .object({
    id,
    action,
    minutes:z.union([z.literal(0),z.literal(15),z.literal(60),z.literal(360),z.literal(1440)]).optional(),
    columns:z.array(id).max(2000).optional(),
    extraCatalogs:z.array(id).max(2).default([]),
    inference:id.optional(),
    receiver:z.string().length(64).optional(),
    useCorrections:z.boolean().default(false),
    standard:z.array(z.string().trim().min(1).max(500)).min(1).max(2000).optional(),
    after:id.optional(),
    page:z.number().int().min(1).max(10000).default(1),
    keyword:z.string().trim().max(120).default(""),
    document:wkId.optional(),
    picks:z.array(z.strictObject({document:wkId,chunk:wkId,start:z.number().int().min(0).max(179999).default(0),revision:z.number().int().nonnegative()})).min(1).max(4).optional(),
    goal: z.string().trim().min(1).max(1200).optional(),
    advanced:z.boolean().default(false),
    pinned:z.string().length(64).optional(),
    consent: z.literal(true).optional(),
    evidence: windowInput.optional(),
    documents:z.array(windowInput).min(1).max(4).optional(),
    acknowledged:z.array(id).max(2000).default([]),
    source: id.optional(),
    name: z.string().trim().max(100).optional(),
    config: sourceInput.optional(),
    connection: connectionInput.optional(),
    access: catalogAccess.optional(),
    profile: id.optional(),
    database: z.string().trim().min(1).max(128).optional(),
    disabled: z.boolean().optional(),
    template: templateSchema.optional(),
    key: id.optional(),
    version: z.number().int().optional(),
    job: id.optional(),
    candidate: id.optional(),
    verdict: z.enum(["accept", "reject", "withdraw"]).optional(),
    reason: z.string().trim().max(500).default(""),
    subject: id.optional(),
    object: id.optional(),
    predicate: id.optional(),
    cr: id.optional(),
    revision: z.number().int().optional(),
    run: id.optional(),
    data: z.string().max(1000000).optional(),
    bases: z.array(id).min(1).max(40).optional(),
    selected: z.array(id).max(10000).default([]),
    locks: z.array(id).max(10000).optional(),
    ignored: z.array(id).max(10000).optional(),
    format: z.enum(["json", "yaml"]).default("json"),
    scope: z.array(id).min(1).max(100).optional(),
  })
  .strict();
type Params = z.infer<typeof params>;
type Item = typeof ontModels.$inferSelect;
async function cancelSourceJobs(tx: DbInstance, space: string, modelId: string, source: string) {
  await tx.update(ontJobs)
    .set({ state: "cancelled", lease: null, until: null, updatedAt: new Date(),
      input: sql`${ontJobs.input}-'sealed'` })
    .where(and(
      eq(ontJobs.space, space),
      eq(ontJobs.modelId, modelId),
      sql`(${ontJobs.input}->>'source' = ${source} or (${ontJobs.input}->'sources') ? ${source})`,
      inArray(ontJobs.state, ["queued", "running", "failed"]),
    ));
}
const empty: Model = { concepts: [], relations: [] };
function safe<T>(op: () => T): T {
  try {
    return op();
  } catch (e) {
    if (e instanceof SourceError) throw e;
    const code = e instanceof Error && /^[A-Z_]+$/.test(e.message) ? e.message : "BAD_DOCUMENT";
    return unavailable(code);
  }
}
async function checkDoc(db: DbInstance, doc: string, space: string) {
  const [n] = await db
    .select({ id: nodes.id })
    .from(nodes)
    .where(
      and(
        eq(nodes.spaceId, space),
        eq(nodes.type, "doc"),
        eq(nodes.id, doc),
        isNull(nodes.archivedAt),
        isNull(nodes.deletedAt),
        buildNodeVisibilityCondition(db),
      ),
    );
  if (!n) unavailable("SCOPE_DENIED");
}
export async function integrate(db: DbInstance, item: Item, actor: string, raw: unknown, signal?:AbortSignal) {
  const q = params.parse(raw),
    { space, id: modelId } = item,
    o = { space, modelId, actor };
  const sourceWhere = and(eq(ontSources.space, space), eq(ontSources.modelId, modelId));
  switch (q.action) {
    case "wk-sync-schedule":
    case "wk-sync-clock":
    case "wk-sync-tick":return schedule(db,o,id.parse(q.source),q.action,q.minutes);
    case "pg-controls":
    case "pg-grant":{
      const s=await sourceFor(db,modelId,id.parse(q.source));
      const c=configured(s);
      if(c.kind!=="postgres")return unavailable("BAD_SOURCE");
      const tables=resolveProfile(c).queryTables?.filter(t=>t.model===modelId&&t.schema===c.schema);
      if(!tables?.length)return unavailable("SCOPE_DENIED");
      const choices=tables.map(t=>({name:t.table,concept:t.concept,fields:Object.entries(t.fields).map(([key,column])=>({key:t.concept+"/"+key,column}))}));
      const allowed=choices.flatMap(t=>t.fields.map(f=>f.key));
      if(q.action==="pg-grant"){
        if(!q.columns||q.columns.some(k=>!allowed.includes(k)))return unavailable("SCOPE_DENIED");
        const selected=[...new Set(q.columns)].sort();
        const [saved]=await db.update(ontSources).set({config:{...s.config,columns:selected,scopeRevision:crypto.randomUUID()}})
          .where(and(sourceWhere,eq(ontSources.id,s.id),isNull(ontSources.disabled),sql`${ontSources.config}=${JSON.stringify(s.config)}::jsonb`)).returning();
        if(!saved)fail("连接已变化，请重新加载");
        return {selected,choices};
      }
      return {choices,selected:s.config.columns??allowed};
    }
    case "wk-sync-impact":
    case "wk-sync-apply":
      return reviewImpact(db,item,o,id.parse(q.source),id.parse(q.job),q,async (catalog,bases)=>(await discover(db,item,catalog,bases)).artifact);
    case "wk-sync-start":
    case "wk-sync-status":
    case "wk-sync-step":
    case "wk-sync-retry":
    case "wk-sync-cancel":
      return syncDocuments(db,o,q.action,id.parse(q.source),q.job,q.key);
    case "ai-recheck": {
      const [saved]=await db.select({report:ontImports.report}).from(ontImports).where(and(
        eq(ontImports.space,space),eq(ontImports.modelId,modelId),eq(ontImports.status,"applied"),
        eq(ontImports.id,id.parse(q.run)),sql`${ontImports.source} like 'ai/%'`));
      if(!saved?.report.ai?.applied)fail("未找到采纳记录");
      const ai=saved.report.ai;
      const changes=[];
      for(const ref of ai.catalogs??[]){
        const label:string="附加目录 "+(changes.length+1);
        try{const fresh=await discover(db,item,ref.source);changes.push({label,state:fresh.artifact===ref.digest?"unchanged":"changed"})}
        catch{changes.push({label,state:"unavailable"})}
      }
      if(ai.catalog){
        try{
          const fresh=await discover(db,item,ai.catalog.source,saved.report.bases);
          changes.push({label:"结构目录",state:fresh.artifact===ai.catalog.digest?"unchanged":"changed"});
        }catch{
          changes.push({label:"结构目录",state:"unavailable"});
        }
      }
      for(const [index,ref] of references(ai).entries()){
        signal?.throwIfAborted();
        const label=`文档 ${index+1}`;
        try{
          const fresh=await evidenceWindow(db,modelId,ref);
          changes.push({label,state:fresh.fingerprint===hash(ref)?"unchanged":"changed"});
        }catch{
          changes.push({label,state:"unavailable"});
        }
      }
      await assertNodePermission(modelId,"write");
      return {changes};
    }
    case "wk-documents":
    case "wk-chunks":
    case "wk-preview": {
      const source=id.parse(q.source);
      const initial=await sourceFor(db,modelId,source);
      const c=configured(initial);
      if(c.kind!=="weknora")return unavailable("BAD_SOURCE");
      const guard=async()=>{
        signal?.throwIfAborted();
        await assertNodePermission(modelId,"write");
        const current=await sourceFor(db,modelId,source);
        if(hash(current.config)!==hash(initial.config))return unavailable("SOURCE_CHANGED");
      };
      await probeKnowledge(c);
      await guard();
      if(q.action!=="wk-preview"){
        const data=await browseWk(c,q.page,q.keyword,q.action==="wk-chunks"?wkId.parse(q.document):undefined);
        await guard();
        return data;
      }
      if(!q.picks)fail("请勾选待核对的分块");
      const seen=new Set<string>();
      const windows=[];
      for(const ref of q.picks){
        const key=JSON.stringify([ref.document,ref.chunk,ref.start]);
        if(seen.has(key))fail("请勿重复选择片段");
        seen.add(key);
        const current=await evidenceWindow(db,modelId,{source,...ref});
        if(current.evidence.revision!==String(ref.revision))return unavailable("EVIDENCE_CHANGED");
        windows.push(current);
        await guard();
      }
      const history=await db.select({documents:sql<unknown>`${ontImports.report}->'ai'->'documents'`})
        .from(ontImports).where(and(eq(ontImports.space,space),eq(ontImports.modelId,modelId),
          eq(ontImports.status,"applied"),sql`${ontImports.source} like 'ai/%'`))
        .orderBy(desc(ontImports.createdAt)).limit(10);
      const prior=history.flatMap(r=>Array.isArray(r.documents)?r.documents:[]);
      await guard();
      return {windows:windows.map(w=>{
        const v=w.evidence;
        const last=prior.find(e=>e?.source===source&&e.document===v.document&&e.chunk===v.chunk&&e.start===v.start);
        return {...w,change:!last?"new":hash(last)===w.fingerprint?"unchanged":"changed"};
      })};
    }
    case "ai-jobs":return modelTasks(db,o);
    case "ai-cancel":
    case "ai-retry":
    case "ai-step":
      return modelTask(db,o,id.parse(q.job),q.action,item.revision,async(payload,lease)=>{
        const task=params.parse(payload);
        if(task.action!=="ai-preview"||task.id!==modelId)fail("建模任务已失效");
        return exchange(db,item,o,task,lease.signal,lease);
      });
    case "ai-result":{
      const [job]=await db.select().from(ontJobs).where(and(eq(ontJobs.id,id.parse(q.job)),eq(ontJobs.space,space),
        eq(ontJobs.modelId,modelId),eq(ontJobs.actor,actor),eq(ontJobs.kind,"model"),eq(ontJobs.state,"done")));
      if(!job||job.version!==item.revision)fail("草稿已变更，请重新生成");
      return exchange(db,item,o,{...q,run:id.parse(job.outcome.run),revision:item.revision});
    }
    case "base-page":
      if(q.bases?.length!==1) fail("请选择一张工作区表");
      return previewBase(q.bases[0],q.after);
    case "ai-context":
      if (!q.evidence) fail("请先选择文档来源");
      return evidenceWindow(db,modelId,q.evidence);
    case "ai-history": {
      let revision=item.revision,body=item.draft;
      if(q.version!==undefined){
        const [version]=await db.select({body:ontVersions.body,revision:sql<unknown>`${commits.payload}->'revision'`})
          .from(ontVersions)
          .innerJoin(operations,and(eq(operations.changeRequestId,ontVersions.cr),eq(operations.nodeId,modelId),
            eq(operations.spaceId,space),eq(operations.operation,"ontology_publish")))
          .innerJoin(commits,and(eq(commits.id,operations.headCommitId),eq(commits.spaceId,space),
            sql`${commits.payload}->>'digest'=${ontVersions.digest}`))
          .where(and(eq(ontVersions.space,space),eq(ontVersions.modelId,modelId),eq(ontVersions.version,q.version)));
        if(!version||typeof version.revision!=="number")fail("发布版本或提交记录不存在");
        revision=version.revision;
        body=version.body;
      }
      const rows=await db.select({run:ontImports.id,createdAt:ontImports.createdAt,report:ontImports.report})
        .from(ontImports).where(and(eq(ontImports.space,space),eq(ontImports.modelId,modelId),
          eq(ontImports.status,"applied"),sql`${ontImports.source} like 'ai/%'`,
          sql`${ontImports.revision} < ${revision}`))
        .orderBy(desc(ontImports.revision),desc(ontImports.id)).limit(10).offset((q.page-1)*10);
      return rows.filter(r=>r.report.ai?.applied&&r.report.ai.applied.revision<=revision).map(({report,...rest})=>({...rest,
        ...(q.standard?{evaluation:evaluateQuality(qualityKeys(report.model),q.standard,Math.max(report.ai!.offered??0,report.ai!.applied!.paths.length),report.ai!.applied!.paths.length)}:{}),
        adjustments:report.adjustments?.filter(a=>a.revision<=revision),ai:{...report.ai,
        feedback:changesSinceApproval(report,body)}}));
    }
    case "sources": {
      const docs = await db
        .select({ id: nodes.id, name: nodes.name })
        .from(nodes)
        .where(
          and(
            eq(nodes.spaceId, space),
            eq(nodes.type, "doc"),
            isNull(nodes.archivedAt),
            isNull(nodes.deletedAt),
            buildNodeVisibilityCondition(db),
          ),
        );
      const sources = await db.select().from(ontSources).where(sourceWhere);
      const connections = sources.filter(s=>sourceAllowed(s.id)).flatMap((s) => {
        let ready = !s.disabled;
        try {
          // Keep authorized disabled connections manageable. A revoked
          // workspace profile must not expose its cached database name.
          const c = configured(teamMode() && s.disabled ? {...s, disabled:null} : s);
          if (c.kind === "doc" && !docs.some((x) => x.id === c.doc)) ready = false;
        } catch {
          if (teamMode()) return [];
          ready = false;
        }
        let settings;
        if (!teamMode() && typeof s.config.sealed === "string") {
          try {
            const {endpoint, tenant, scope, auth} = openConnection(s.config.sealed, JSON.stringify([space, modelId, s.id]));
            settings = {endpoint, tenant, scope, auth};
          } catch { ready = false; }
        }
        const queryOnly=s.kind==="postgres"&&ready&&safe(()=>{const c=configured(s);return c.kind==="postgres"&&!!resolveProfile(c).queryTables});
        return [{ id: s.id, name: s.name, kind: s.kind, disabled: !!s.disabled, ready, settings,queryOnly, databaseName: s.config.databaseName }];
      });
      const visible = new Set(connections.map(c=>c.id));
      const manage=!teamMode()||!!(teamScope()?.roles.includes("source") && teamScope()?.sources.includes("*"))
      return { aiModel:localModel(),inference:profilesAI().map(p=>({provider:p.provider,id:p.id,model:p.model,receiver:hash(p),host:p.provider==="Ollama"?"本机":new URL(p.url).host})), docs:manage?docs:[], connections, registry:manage?registry():[], jobs: (await listJobs(db,o)).filter(j=>!teamMode() || visible.has(String(j.source))) };
    }
    case "doc-create": {
      if (!q.data?.trim() || q.data.length > 180000 || !q.name)
        fail("请提供文档标题和正文，最多 18 万字符");
      const doc = await createDoc({
        slug: "evidence-" + crypto.randomUUID(),
        name: q.name,
        body: q.data,
        visibility: teamMode()?"workspace":"private",
      });
      if (!doc.materialized) fail("文档等待审批");
      return { doc: doc.node.id };
    }
    case "auto-databases":
    case "auto-connect": {
      if (q.profile) {
        if (q.action !== "auto-databases" || q.source || q.access) fail("请选择一个服务端连接");
        return {databases:await autoDatabases(autoProfile(q.profile))};
      }
      if (teamMode() || process.env.ONTOLOGY_LOCAL !== "1") fail("请选择服务端连接");
      const previous = q.source ? await sourceFor(db, modelId, q.source) : undefined;
      let access = q.access;
      if (previous) {
        if (previous.kind !== "auto" || typeof previous.config.sealed !== "string")
          return unavailable("SCOPE_DENIED");
        const saved = openConnection(previous.config.sealed, JSON.stringify([space,modelId,previous.id]));
        if (access && (saved.endpoint !== access.endpoint || saved.auth !== access.auth))
          return unavailable("SCOPE_DENIED");
        access ??= catalogAccess.parse({endpoint:saved.endpoint,auth:saved.auth,token:saved.token});
      }
      if(!access) return unavailable("SCOPE_DENIED");
      const databases = await autoDatabases({...access,kind:"auto",id:"direct",scopes:[],credentialRef:"",tenant:"",timeout:10000});
      if(q.action==="auto-databases") return {databases};
      const selected = databases.find(x=>x.id===q.database);
      if(!selected || !q.name) return unavailable("AUTO_SCOPE_INVALID");
      const value = connectionInput.parse({...access,kind:"auto",scope:selected.id});
      const config = directSource(value);
      const sig=signature(config);
      const source=hash([space,modelId,sig]);
      const saved={...config,signature:sig,databaseName:selected.name,sealed:sealConnection(value,JSON.stringify([space,modelId,source]))};
      const sourceName=q.name;
      await db.transaction(async tx=>{
        if(previous){
          const [current] = await tx.select().from(ontSources).where(and(sourceWhere,eq(ontSources.id,previous.id))).for("update");
          if (!current || current.disabled || current.config.sealed!==previous.config.sealed) fail("连接已变化，请刷新后重试");
          if(previous.id!==source){
            const [existing] = await tx.select().from(ontSources).where(and(sourceWhere,eq(ontSources.id,source)));
            if(existing&&!existing.disabled) fail("该数据库已经添加，请直接使用已有连接");
            await tx.update(ontSources).set({disabled:new Date()}).where(and(sourceWhere,eq(ontSources.id,previous.id)));
            await cancelSourceJobs(tx as unknown as DbInstance, space, modelId, previous.id);
          }
        }
        await tx.insert(ontSources).values({id:source,space,modelId,kind:"auto",name:sourceName,config:saved})
          .onConflictDoUpdate({target:ontSources.id,set:{name:sourceName,config:saved,disabled:null}});
      });
      return {source, databaseName:selected.name};
    }
    case "source-connect": {
      if (teamMode() || process.env.ONTOLOGY_LOCAL !== "1") fail("团队空间请使用管理员配置的服务端连接");
      if (!q.name || !q.connection) fail("请填写连接名称、服务地址、授权范围和凭据");
      const value = q.connection;
      if (value.kind === "auto") fail("请从数据库列表选择数据库");
      const config = directSource(value);
      if (config.kind !== "weknora") return unavailable("BAD_SOURCE");
      const verifiedChunks = await verifyKnowledgeAccess(config);
      const signatureValue = signature(config);
      const source = hash([space, modelId, signatureValue]);
      const sealed = sealConnection(value, JSON.stringify([space, modelId, source]));
      const saved = {...config, signature: signatureValue, sealed};
      const insert = db.insert(ontSources).values({id:source, space, modelId, kind:value.kind, name:q.name, config:saved});
      // Allow registering a new, empty KB. Never overwrite a working credential
      // when no enabled chunk was available to verify the replacement.
      const [record] = await (verifiedChunks
        ? insert.onConflictDoUpdate({target:ontSources.id, set:{name:q.name, config:saved}})
        : insert.onConflictDoNothing({target:ontSources.id})).returning();
      if (!record) return unavailable("NO_VERIFIABLE_CHUNK");
      return {source, verifiedChunks};
    }
    case "source-add": {
      const c = sourceInput.parse(q.config);
      if (!q.name) fail("请填写来源名称");
      const selected = c.kind==="auto" ? (await autoDatabases(resolveProfile(c))).find(x=>x.id===c.database) : undefined;
      if (c.kind==="auto" && !selected) return unavailable("AUTO_SCOPE_INVALID");
      if (c.kind === "doc") await checkDoc(db, c.doc, space);
      const sig = safe(() => signature(c));
      const source = hash([space, modelId, sig]);
      await db
        .insert(ontSources)
        .values({
          id: source,
          modelId,
          space,
          kind: c.kind,
          name: q.name,
          config: { ...c, signature: sig, databaseName: selected?.name },
        })
        .onConflictDoUpdate({ target: ontSources.id, set: { name: q.name, ...(selected ? {config:{...c,signature:sig,databaseName:selected.name}} : {}) } });
      return { source };
    }
    case "source-toggle": {
      const source = id.parse(q.source),
        disabled = z.boolean().parse(q.disabled);
      await db.transaction(async (tx) => {
        const [s] = await tx
          .update(ontSources)
          .set({ disabled: disabled ? new Date() : null })
          .where(and(sourceWhere, eq(ontSources.id, source)))
          .returning();
        if (!s) fail("来源不存在");
        if (!disabled) {
          const c = configured(s);
          if (c.kind === "doc") await checkDoc(tx as unknown as DbInstance, c.doc, space);
        } else {
          await cancelSourceJobs(tx as unknown as DbInstance, space, modelId, source);
        }
      });
      return { ok: true };
    }
    case "source-probe": {
      const s = await sourceFor(db, modelId, id.parse(q.source)),
        c = configured(s);
      if (c.kind === "weknora")
        return {
          capability:
            (await probeKnowledge(c)) === false
              ? "知识库可读 · 图关闭"
              : "知识库可读 · 图能力以试抽为准",
        };
      if (c.kind === "doc") {
        await readSegment(s, { chunk: c.doc, document: c.doc });
        return { capability: "RustFS 原文可读" };
      }
      if (c.kind==="auto") {
        const catalog=await autoDatabases(resolveProfile(c));
        const selected=catalog.find(db=>db.id===c.database);
        if (!selected) return unavailable("AUTO_SCOPE_INVALID");
        try {
          const { report } = await discover(db, item, s.id);
          return { capability: "只读目录可用 · " + report.model.concepts.length + " 个对象", databaseName:selected.name };
        } catch(error) {
          if (error instanceof SourceError && error.code === "COMPILING")
            return { capability: selected.name + " 目录可读，远端模型正在编译，暂不可扫描", compiling:true };
          throw error;
        }
      }
      const { report } = await discover(db, item, s.id);
      return { capability: "只读目录可用 · " + report.model.concepts.length + " 个对象" };
    }
    case "extract-preview":
    case "extract-run":
      return startExtraction(
        db,
        o,
        id.parse(q.source),
        templateSchema.parse(q.template),
        q.version ?? 0,
        q.action === "extract-run" ? id.parse(q.key) : undefined,
      );
    case "job-step":
    case "job-cancel":
    case "job-retry":
      return runJob(db, o, id.parse(q.job), q.action);
    case "candidates":
      return visibleEvidence(db, modelId);
    case "candidate-decide":
      return decide(
        db,
        modelId,
        { ...q, candidate: id.parse(q.candidate) },
        q.verdict ?? fail("请选择裁决"),
      );
    case "candidate-approve": {
      const [record] = await db
        .select({ cr: requests.id, status: requests.status })
        .from(ontCandidates)
        .innerJoin(
          requests,
          and(
            eq(requests.id, ontCandidates.cr),
            eq(requests.spaceId, space),
            eq(requests.nodeId, modelId),
          ),
        )
        .where(
          and(
            eq(ontCandidates.modelId, modelId),
            eq(ontCandidates.space, space),
            eq(ontCandidates.id, id.parse(q.candidate)),
            eq(ontCandidates.cr, id.parse(q.cr)),
            eq(ontCandidates.status, "review"),
          ),
        );
      if (!record) fail("待审记录已变化");
      if (record.status === "in_review" || record.status === "changes_requested")
        await reviewChangeRequest(record.cr, {
          verdict: "approved",
          reason: q.reason || "本机明确复核事实",
        });
      await mergeChangeRequest(record.cr);
      return { cr: record.cr };
    }
    default:
      return exchange(db, item, o, q, signal);
  }
}

async function discover(db: DbInstance, item: Item, source: string, bases?: string[]) {
  const guard = async () => {
    await assertNodePermission(item.id, "write");
    if (!bases) await sourceFor(db, item.id, source);
  };
  let report: Proposal, artifact: string | undefined;
  if (bases) {
    report = await scanBases(bases, item.draft, guard);
    report.bases = bases;
  } else {
    const c = configured(await sourceFor(db, item.id, source));
    if (c.kind === "auto") {
      const text = await remoteModel(c);
      report = safe(() => readModel(text, source, c.database));
      artifact = hash(text);
    } else if (c.kind === "postgres") {
      try {
        report = await scanPostgres(c, source, item.draft, guard);
      } catch (e) {
        if (e instanceof SourceError) throw e;
        return unavailable("SOURCE_UNAVAILABLE");
      }
    } else return unavailable("BAD_SOURCE");
  }
  await guard();
  report.model = safe(() => modelSchema.parse(report.model));
  return { report, artifact: artifact ?? hash(JSON.stringify(report)) };
}

async function storeArtifact(item: Item, content: string) {
  const bytes = Buffer.from(content);
  const digest = hash(content),
    key = "spaces/" + item.space + "/ontology/" + item.id + "/exchange/" + digest;
  await storage.uploadFileToKey(bytes, key, "application/octet-stream");
  if (!bytes.equals(Buffer.from(await storage.getObject(key)))) fail("RustFS 交换文件回读不一致");
  return digest;
}
async function exchange(db: DbInstance, item: Item, o: Owner, q: Params, signal?:AbortSignal, lease?:JobLease) {
  const { space, modelId } = o;
  const scope = and(
    eq(ontImports.space, space),
    eq(ontImports.modelId, modelId),
    eq(ontImports.id, q.run ?? ""),
    eq(ontImports.status, "preview"),
  );
  if (q.action === "export-model") {
    const [v] = await db
      .select()
      .from(ontVersions)
      .where(
        and(
          eq(ontVersions.modelId, modelId),
          eq(ontVersions.space, space),
          eq(ontVersions.version, q.version ?? item.active),
        ),
      );
    if (!v) fail("请选择已发布的版本");
    const body = v.body.attachments
      ? {...v.body, attachments:v.body.attachments.filter(a=>sourceAllowed(a.id))} : v.body;
    const data = safe(() => portable(body, item.namespace, v.version, q.format, q.scope));
    return {
      data,
      hash: await storeArtifact(item, data),
      name: item.namespace + "-v" + v.version + "." + q.format,
    };
  }
  if (q.action === "import-cancel") {
    await db.update(ontImports).set({ status: "cancelled" }).where(scope);
    return { ok: true };
  }
  if (q.revision !== item.revision || item.pending) fail("草稿已更新或审阅中，请刷新后重新预览");
  function catalogScope(source: string) {
    return and(
      eq(ontCatalogs.space, space),
      eq(ontCatalogs.modelId, modelId),
      eq(ontCatalogs.source, source),
    );
  }
  if (q.action === "import-preview" || q.action === "catalog-scan" || q.action === "ai-preview" || q.action==="ai-queue") {
    let source: string, report: Proposal, artifact: string;
    if (q.action === "ai-preview" || q.action==="ai-queue") {
      if (!q.goal || q.consent!==true || (q.bases && q.source)) fail("请确认发送范围并填写建模需求");
      const bases = q.bases ? [...new Set(q.bases)].sort() : undefined;
      const origin = bases ? "base/"+hash(bases) : q.source;
      const catalog=origin ? {source:origin,...await discover(db,item,origin,bases)} : undefined;
      const extras:NonNullable<NonNullable<Proposal["ai"]>["catalogs"]>=[];
      const selection=modelProfile(q.inference);
      if(q.extraCatalogs.length){
        if(!q.source||!catalog||new Set([q.source,...q.extraCatalogs]).size!==q.extraCatalogs.length+1)fail("请指定互不重复的主目录和附加目录");
        for(const sourceId of q.extraCatalogs){
          const fresh=await discover(db,item,sourceId);
          const target=catalog.report;
          for(const c of fresh.report.model.concepts){
            if(target.model.concepts.some(other=>other.label.normalize("NFKC").trim().toLowerCase()===c.label.normalize("NFKC").trim().toLowerCase())){
              const original=c.label;
              c.label=original.slice(0,78)+" · 目录"+(extras.length+2);
              target.loss.push(original+" 同名对象保持独立，请对照来源确认实体粒度");
            }
            target.model.concepts.push(c);
          }
          target.model.relations.push(...fresh.report.model.relations);
          target.sourceMap={...target.sourceMap,...fresh.report.sourceMap};
          target.loss.push(...fresh.report.loss);
          target.profiles.push(...fresh.report.profiles);
          target.links.push(...fresh.report.links);
          extras.push({source:sourceId,digest:fresh.artifact,kind:fresh.report.format==="Auto-Ontology"?"auto":"postgres"});
        }
      }
      if(q.evidence && q.documents)fail("请只提交一组证据");
      const contexts: Awaited<ReturnType<typeof evidenceWindow>>[]=[];
      for (const ref of q.documents??(q.evidence?[q.evidence]:[])) {
        const context=await evidenceWindow(db,modelId,ref);
        if(ref.fingerprint!==context.fingerprint)fail("证据已变化，请重新预览原文");
        if(contexts.some(c=>c.fingerprint===context.fingerprint))fail("同一片段只能选择一次");
        contexts.push(context);
      }
      const origins=[...new Set(contexts.map(c=>c.evidence.source))].sort();
      const pinned=hash([selection??localModel(),catalog?.artifact??"",extras,item.revision]);
      if(selection?.provider==="OpenAI-compatible"&&q.receiver!==hash(selection))fail("模型接收方发生变化，请重新核对");
      if(lease&&q.pinned!==pinned)return unavailable("SOURCE_CHANGED");
      if(q.action==="ai-queue"){
        if(!selection&&!localModel())return unavailable("AI_DISABLED");
        const sources = [...origins,...q.extraCatalogs, ...(q.source ? [q.source] : [])].sort();
        // The enqueue transaction holds the model lock. Take source locks after
        // discovery so a concurrent switch cannot enqueue work on a retired DB.
        for (const source of sources) await sourceFor(db, modelId, source, true);
        return enqueue(db,o,item.revision,id.parse(q.key),sources,
          {action:"ai-preview",id:modelId,revision:item.revision,goal:q.goal,consent:true,advanced:q.advanced,bases,pinned,
            source:q.source,documents:q.documents,evidence:q.evidence,extraCatalogs:q.extraCatalogs,inference:q.inference,receiver:q.receiver,useCorrections:q.useCorrections});
      }
      await assertNodePermission(modelId,"write");
      for(const source of [...origins,...q.extraCatalogs,...(q.source?[q.source]:[])])await sourceFor(db,modelId,source);
      report=await generate(q.goal,catalog,contexts,signal,q.advanced,lease?.progress,q.inference);
      if(report.ai&&extras.length)report.ai.catalogs=extras;
      if(report.ai?.catalog&&catalog)
        report.ai.catalog.kind=bases?"base":catalog.report.format==="Auto-Ontology"?"auto":"postgres";
      report.loss.push(...duplicateHints(report.model,item.draft));
      source="ai/"+hash([origin??"",origins.length>1?origins:origins[0]??"",...(extras.length?[q.extraCatalogs]:[])]);
      if(q.useCorrections){
        const [prior]=await db.select({report:ontImports.report}).from(ontImports).where(and(eq(ontImports.space,space),eq(ontImports.modelId,modelId),eq(ontImports.source,source),eq(ontImports.status,"applied"))).orderBy(desc(ontImports.revision)).limit(1);
        if(prior)reuseCorrections(report,prior.report,item.draft);
      }
      assess(report,item.draft);
      artifact=hash([report.ai,report.model]);
      await assertNodePermission(modelId,"write");
      if (origin && !bases) await sourceFor(db,modelId,origin);
      for(const ref of origins)await sourceFor(db,modelId,ref);
    } else if (q.action === "import-preview") {
      const text = q.data ?? "";
      report = safe(() => readModel(text, "file/" + (q.name || "native")));
      source = "file/" + (q.name || report.origin || report.format);
      artifact = hash(text);
      // Archive the normalized model only. Native documents may include SQL or private samples.
      await storeArtifact(item, JSON.stringify(report));
    } else {
      const bases = q.bases ? [...new Set(q.bases)].sort() : undefined;
      source = bases ? "base/" + hash(bases) : id.parse(q.source);
      ({ report, artifact } = await discover(db, item, source, bases));
    }
    if (validate(report.model).some((x) => x.code === "DUPLICATE_ID")) fail("来源中包含重复标识");
    const [catalog] = await db.select().from(ontCatalogs).where(catalogScope(report.ai?.catalog?.source??source));
    const { baseline = empty, locks = [], ignored = [] } = catalog ?? {};
    const changes = safe(() => compareModels(baseline, item.draft, report.model, locks, ignored));
    const run = crypto.randomUUID();
    if(report.ai)report.ai.offered=changes.filter(c=>!["locked","ignored","missing"].includes(c.state)).length;
    await db.transaction(async tx=>{
      await lockCurrentGrant(tx as unknown as DbInstance);
      if(report.ai){
        const [current]=await tx.select({id:ontModels.id}).from(ontModels).where(and(eq(ontModels.space,space),
          eq(ontModels.id,modelId),eq(ontModels.revision,item.revision),isNull(ontModels.pending))).for("share");
        if(!current)unavailable("VERSION_CHANGED");
        const ids=[...references(report.ai).map(r=>r.source),...(report.ai.catalogs??[]).map(r=>r.source),report.bases?undefined:report.ai.catalog?.source];
        for(const sourceId of ids)if(sourceId)await sourceFor(tx as unknown as DbInstance,modelId,sourceId,true);
      }
      await tx.insert(ontImports).values({id:run,modelId,space,source,revision:item.revision,hash:artifact,report});
      if(lease)await lease.complete(tx as unknown as DbInstance,run);
    });
    return { run, report, hash: artifact, changes, locks, ignored };
  }
  const [preview] = await db.select().from(ontImports).where(scope);
  if (!preview || preview.revision !== item.revision || preview.report.blocked)
    fail("预览已失效或格式仅支持识别");
  const { source, report } = preview;
  if (source.startsWith("ai/")) {
    const ai=report.ai;
    if (!ai) fail("缺失建模记录，请重新生成");
    for(const extra of ai.catalogs??[])if((await discover(db,item,extra.source)).artifact!==extra.digest)fail("附加目录已更新，请重新生成");
    if (ai.catalog) {
      const fresh=await discover(db,item,ai.catalog.source,report.bases);
      if (fresh.artifact!==ai.catalog.digest) fail("来源目录已更新，请重新生成");
    }
    for(const ref of references(ai)){
      const current=await evidenceWindow(db,modelId,ref);
      if(current.fingerprint!==hash(ref))fail("原文已变化，请重新生成");
    }
    const reviews=requiredReviews(ai,q.selected);
    if(q.action==="import-apply" && (reviews.some(r=>!q.acknowledged.includes(r)) || q.acknowledged.some(r=>!reviews.includes(r))))
      fail("请逐项核对所选建议的文档冲突");
  } else if (!source.startsWith("file/")) {
    const fresh = await discover(db, item, source, report.bases);
    if (fresh.artifact !== preview.hash) fail("来源目录已更新，请重新扫描");
  }
  if(q.action==="ai-result"){
    if(!report.ai)fail("预览已失效");
    const [catalog]=await db.select().from(ontCatalogs).where(catalogScope(report.ai.catalog?.source??source));
    const {baseline=empty,locks=[],ignored=[]}=catalog??{};
    const changes=safe(()=>compareModels(baseline,item.draft,report.model,locks,ignored));
    return {run:preview.id,hash:preview.hash,report,changes,locks,ignored};
  }
  return db.transaction(async (tx) => {
    const [locked] = await tx
      .select()
      .from(ontModels)
      .where(
        and(
          eq(ontModels.id, modelId),
          eq(ontModels.space, space),
          eq(ontModels.revision, item.revision),
          isNull(ontModels.pending),
        ),
      )
      .for("update");
    if (!locked) fail("草稿已更新，请重新预览");
    if (!source.includes("/")) await sourceFor(tx as unknown as DbInstance, modelId, source, true);
    if (source.startsWith("ai/") && report.ai) {
      const refs=[...references(report.ai).map(r=>r.source),...(report.ai.catalogs??[]).map(r=>r.source), report.bases?undefined:report.ai.catalog?.source];
      for (const ref of refs) if(ref) await sourceFor(tx as unknown as DbInstance,modelId,ref,true);
      report.ai.applied={actor:o.actor,paths:[...new Set(q.selected)],revision:item.revision+1,acknowledged:requiredReviews(report.ai,q.selected),reason:q.reason};
    }
    const [run] = await tx.update(ontImports).set({ status: "applied", report }).where(scope).returning();
    if (!run) fail("预览已经关闭");
    const catalogSource=report.ai?.catalog?.source??source;
    const [catalog] = await tx.select().from(ontCatalogs).where(catalogScope(catalogSource));
    const baseline = catalog?.baseline ?? empty;
    const changes = safe(() => compareModels(baseline, item.draft, report.model, [], []));
    const allowed = new Set(changes.map((c) => c.path)),
      tokens = new Set(changes.map((c) => c.token));
    const locks = [...new Set(q.locks ?? catalog?.locks ?? [])],
      ignored = [...new Set(q.ignored ?? catalog?.ignored ?? [])];
    if (
      locks.some((l) => !allowed.has(l) && !catalog?.locks.includes(l)) ||
      ignored.some((t) => !tokens.has(t) && !catalog?.ignored.includes(t))
    )
      fail("预览范围已变化");
    const deltas = safe(() => compareModels(baseline, item.draft, report.model, locks, ignored));
    // Insert new key columns in catalog order regardless of checkbox order.
    const order=new Map(deltas.map((d,i)=>[d.path,i]));
    const selected=report.ai?[...q.selected].sort((a,b)=>(order.get(a)??-1)-(order.get(b)??-1)):q.selected;
    const updated = safe(() =>
      applySelection(item.draft, baseline, report.model, deltas, selected),
    );
    if(report.ai){
      const incomplete=incompleteIdentity(report.model,updated.draft,q.selected);
      if(incomplete)fail(incomplete+" 的复合业务键需按建议顺序完整采纳，请检查键字段和必填约束");
    }
    const values = { baseline: updated.baseline, locks, ignored, updatedAt: new Date() };
    await tx
      .insert(ontCatalogs)
      .values({ id: crypto.randomUUID(), space, modelId, source:catalogSource, ...values })
      .onConflictDoUpdate({
        target: [ontCatalogs.space, ontCatalogs.modelId, ontCatalogs.source],
        set: values,
      });
    const revision = item.revision + 1;
    await tx
      .update(ontModels)
      .set({
        draft: q.selected.length ? updated.draft : item.draft,
        revision,
        restoredFrom: item.restoredFrom,
      })
      .where(and(eq(ontModels.id, modelId), eq(ontModels.space, space)));
    return { revision, applied: q.selected.length };
  });
}
