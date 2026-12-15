import "server-only";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { storage } from "openlib/storage";
import { z } from "zod";
import type { DbInstance } from "../../db";
import { busabaseNodes as nodes, busabaseChangeRequests as requests } from "../../db/schema";
import { mergeChangeRequest, reviewChangeRequest } from "../../logic/cr-lifecycle";
import { assertNodePermission, buildNodeVisibilityCondition } from "../../logic/node-acl";
import { createDoc } from "../doc/handlers";
import { decide, sourceFor, visibleEvidence } from "./assertions";
import { scanBases, scanPostgres } from "./catalog";
import {
  configured,
  hash,
  probeKnowledge,
  readSegment,
  registry,
  remoteModel,
  SourceError,
  signature,
  unavailable,
} from "./connectors";
import { applySelection, compareModels, type Proposal, portable, readModel } from "./discovery";
import { listJobs, type Owner, runJob, startExtraction } from "./extraction";
import { sourceInput, templateSchema } from "./knowledge";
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
const action = z.enum([
  "sources",
  "source-add",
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
    source: id.optional(),
    name: z.string().trim().max(100).optional(),
    config: sourceInput.optional(),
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
export async function integrate(db: DbInstance, item: Item, actor: string, raw: unknown) {
  const q = params.parse(raw),
    { space, id: modelId } = item,
    o = { space, modelId, actor };
  const sourceWhere = and(eq(ontSources.space, space), eq(ontSources.modelId, modelId));
  switch (q.action) {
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
      const connections = sources.map((s) => {
        let ready = true;
        try {
          const c = configured(s);
          if (c.kind === "doc" && !docs.some((x) => x.id === c.doc)) ready = false;
        } catch {
          ready = false;
        }
        return { id: s.id, name: s.name, kind: s.kind, disabled: !!s.disabled, ready };
      });
      return { docs, connections, registry: registry(), jobs: await listJobs(db, o) };
    }
    case "doc-create": {
      if (!q.data?.trim() || q.data.length > 180000 || !q.name)
        fail("请提供文档标题和正文，最多 18 万字符");
      const doc = await createDoc({
        slug: "evidence-" + crypto.randomUUID(),
        name: q.name,
        body: q.data,
        visibility: "private",
      });
      if (!doc.materialized) fail("文档等待审批");
      return { doc: doc.node.id };
    }
    case "source-add": {
      const c = sourceInput.parse(q.config);
      if (!q.name) fail("请填写来源名称");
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
          config: { ...c, signature: sig },
        })
        .onConflictDoUpdate({ target: ontSources.id, set: { name: q.name } });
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
          await tx
            .update(ontJobs)
            .set({ state: "cancelled", lease: null, until: null, updatedAt: new Date() })
            .where(
              and(
                eq(ontJobs.space, space),
                eq(ontJobs.modelId, modelId),
                sql`${ontJobs.input}->>'source' = ${source}`,
                inArray(ontJobs.state, ["queued", "running"]),
              ),
            );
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
      return exchange(db, item, o, q);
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
async function exchange(db: DbInstance, item: Item, o: Owner, q: Params) {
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
    const data = safe(() => portable(v.body, item.namespace, v.version, q.format, q.scope));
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
  if (q.action === "import-preview" || q.action === "catalog-scan") {
    let source: string, report: Proposal, artifact: string;
    if (q.action === "import-preview") {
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
    const [catalog] = await db.select().from(ontCatalogs).where(catalogScope(source));
    const { baseline = empty, locks = [], ignored = [] } = catalog ?? {};
    const changes = safe(() => compareModels(baseline, item.draft, report.model, locks, ignored));
    const run = crypto.randomUUID();
    await db
      .insert(ontImports)
      .values({ id: run, modelId, space, source, revision: item.revision, hash: artifact, report });
    return { run, report, hash: artifact, changes, locks, ignored };
  }
  const [preview] = await db.select().from(ontImports).where(scope);
  if (!preview || preview.revision !== item.revision || preview.report.blocked)
    fail("预览已失效或格式仅支持识别");
  const { source, report } = preview;
  if (!source.startsWith("file/")) {
    const fresh = await discover(db, item, source, report.bases);
    if (fresh.artifact !== preview.hash) fail("来源目录已更新，请重新扫描");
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
    const [run] = await tx.update(ontImports).set({ status: "applied" }).where(scope).returning();
    if (!run) fail("预览已经关闭");
    const [catalog] = await tx.select().from(ontCatalogs).where(catalogScope(source));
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
    const updated = safe(() =>
      applySelection(item.draft, baseline, report.model, deltas, q.selected),
    );
    const values = { baseline: updated.baseline, locks, ignored, updatedAt: new Date() };
    await tx
      .insert(ontCatalogs)
      .values({ id: crypto.randomUUID(), space, modelId, source, ...values })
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
