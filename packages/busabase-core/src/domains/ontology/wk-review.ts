import "server-only";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { DbInstance } from "../../db";
import { sourceFor } from "./assertions";
import { evidenceWindow } from "./ai";
import { references } from "./ai-evidence";
import { hash, SourceError, unavailable } from "./connectors";
import { compareModels, applySelection } from "./discovery";
import type { Owner } from "./extraction";
import { fail } from "./merge";
import { validate } from "./model";
import { ontCatalogs, ontImports, ontModels } from "./schema";
import { lockCurrentGrant } from "./team";
import { completedScan } from "./wk-sync";
import { impactPlan } from "./wk-impact";

type Input = {
  action: string;
  revision?: number;
  run?: string;
  pinned?: string;
  selected: string[];
  key?: string;
};
export async function reviewImpact(
  db: DbInstance,
  item: typeof ontModels.$inferSelect,
  o: Owner,
  source: string,
  job: string,
  q: Input,
  discover: (source: string, bases?: string[]) => Promise<string>,
) {
  const { modelId, space, actor } = o;
  if (item.pending || q.revision !== item.revision) fail("草稿已更新或正在审阅，请刷新");
  const scan = await completedScan(db, o, source, job);
  const blocks = new Map(scan.blocks.map((b) => [JSON.stringify([b.document, b.chunk]), b]));
  const runs = await db
    .select()
    .from(ontImports)
    .where(
      and(
        eq(ontImports.space, space),
        eq(ontImports.modelId, modelId),
        eq(ontImports.status, "applied"),
        sql`${ontImports.source} like 'ai/%'`,
      ),
    )
    .orderBy(desc(ontImports.revision));
  // Newest first, including later decisions from a different library. Only
  // a full replacement shadows every older field. Expose this source only.
  const latest = new Map<string, number>();
  const candidates = runs.flatMap((run) => {
    const ai = run.report.ai;
    if (!ai?.applied) return [];
    const paths = ai.applied.paths.filter(
      (p) => !latest.has(p) && !latest.has(p.split("/")[0] + "/*"),
    );
    for (const path of paths) latest.set(path, run.revision);
    if (!paths.length) return [];
    return references(ai).flatMap((ref, index) => {
      if (ref.source !== source) return [];
      const block = blocks.get(JSON.stringify([ref.document, ref.chunk]));
      if (
        block?.ready &&
        ref.digest === block.digest &&
        ref.revision === String(block.revision) &&
        !run.report.adjustments?.some(
          (a) => a.evidence.document === ref.document && a.evidence.chunk === ref.chunk,
        )
      )
        return [];
      const key = hash([run.id, index]);
      return [{ run, ai, ref, block, key, paths }];
    });
  });
  const options = candidates.map(({ key, run, ref }) => ({
    key,
    revision: run.revision + 1,
    document: ref.document,
    chunk: ref.chunk,
    start: ref.start,
  }));
  const chosen = q.key ? candidates.find((x) => x.key === q.key) : candidates[0];
  if (!chosen) {
    if (q.key || q.action === "wk-sync-apply") fail("变更预览已失效");
    return { options };
  }
  const { run, ai, ref, block, key, paths } = chosen;
  const catalogSource = ai.catalog?.source ?? run.source;
  const scope = and(
    eq(ontCatalogs.space, space),
    eq(ontCatalogs.modelId, modelId),
    eq(ontCatalogs.source, catalogSource),
  );
  const [catalog] = await db.select().from(ontCatalogs).where(scope);
  if (!catalog) fail("缺少已采纳的基线");
  let window: Awaited<ReturnType<typeof evidenceWindow>> | undefined;
  if (block?.ready) {
    try {
      window = await evidenceWindow(db, modelId, ref);
    } catch (error) {
      // A shortened or inactive document must not hide the selector for the
      // other candidates. Permission errors and all writes still fail closed.
      if (
        q.action !== "wk-sync-impact" ||
        !(error instanceof SourceError) ||
        !["DOCUMENT_REQUIRED", "DOCUMENT_INACTIVE", "BAD_CONTRACT"].includes(error.code)
      )
        throw error;
      return { options, key, rows: [], unavailable: true };
    }
  }
  if (
    window &&
    (window.evidence.digest !== block?.digest ||
      window.evidence.revision !== String(block?.revision))
  ) {
    if (q.action === "wk-sync-impact") return { options, key, rows: [], unavailable: true };
    return unavailable("EVIDENCE_CHANGED");
  }
  const superseded = new Set(
    [...latest].filter(([, revision]) => revision > run.revision).map(([path]) => path),
  );
  const report = { ...run.report, ai: { ...ai, applied: { ...ai.applied!, paths } } };
  const plan = impactPlan(
    item.draft,
    {
      report,
      baseline: catalog.baseline,
      locks: catalog.locks,
      ignored: catalog.ignored,
      superseded,
    },
    {
      document: ref.document,
      chunk: ref.chunk,
      index: block?.index ?? 0,
      revision: block?.revision ?? 0,
      state: block?.ready ? "updated" : block ? "disabled" : "removed",
    },
    source,
    window,
  );
  const rows = plan.rows.map((row) => {
    const basis = ai.basis?.find((b) => b.id === row.id);
    if (row.state === "review" && basis?.matches.some((m) => references(ai)[m.index] !== ref))
      row.state = "ambiguous";
    const excerpt =
      row.proof && window
        ? window.text.slice(row.proof.start - ref.start, row.proof.end - ref.start)
        : undefined;
    return { ...row, excerpt };
  });
  const pinned = hash([
    o,
    source,
    job,
    key,
    item.revision,
    window?.evidence ?? null,
    rows,
    run.id,
    catalog.baseline,
    catalog.locks,
    catalog.ignored,
  ]);
  if (q.action === "wk-sync-impact") return { options, key, rows, pinned };
  if (
    !window ||
    q.key !== key ||
    q.pinned !== pinned ||
    !q.selected.length ||
    new Set(q.selected).size !== q.selected.length
  )
    fail("变更预览已失效或未选择变更");
  const fields = q.selected.map((path) => {
    const row = rows.find((r) => r.path === path);
    const change = plan.changes.get(path);
    if (!row?.proof || row.state !== "review" || !change) fail("请选择可采纳的变更");
    change();
    return { path, before: row.current, after: row.proposed, ...row.proof };
  });
  if (ai.catalog && (await discover(ai.catalog.source, run.report.bases)) !== ai.catalog.digest)
    fail("来源目录已更新，请重新生成");
  for(const extra of ai.catalogs??[])if(await discover(extra.source)!==extra.digest)fail("附加目录已更新，请重新生成");
  const delta = compareModels(
    catalog.baseline,
    item.draft,
    plan.model,
    catalog.locks,
    catalog.ignored,
  );
  if (q.selected.some((path) => !delta.some((d) => d.path === path && d.state === "update")))
    fail("原有字段或锁定状态已更改");
  const updated = applySelection(item.draft, catalog.baseline, plan.model, delta, q.selected);
  const existing = new Set(validate(item.draft).map(hash));
  if (validate(updated.draft).some((e) => !existing.has(hash(e))))
    fail("变更导致模型校验失败，请人工修订");
  return db.transaction(async (tx) => {
    const dbtx = tx as unknown as DbInstance;
    await lockCurrentGrant(dbtx);
    const [fresh] = await tx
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
    if (!fresh) fail("草稿已更新，请重新预览");
    await sourceFor(dbtx, modelId, source, true);
    if (ai.catalog && !run.report.bases) await sourceFor(dbtx, modelId, ai.catalog.source, true);
    for(const extra of ai.catalogs??[])await sourceFor(dbtx,modelId,extra.source,true);
    await completedScan(dbtx, o, source, job);
    const [base] = await tx.select().from(ontCatalogs).where(scope).for("update");
    if (
      !base ||
      hash([base.baseline, base.locks, base.ignored]) !==
        hash([catalog.baseline, catalog.locks, catalog.ignored])
    )
      fail("基线已变化，请重新预览");
    const revision = item.revision + 1;
    const audit = { actor, revision, job, fingerprint: pinned, evidence: window.evidence, fields };
    await tx
      .update(ontImports)
      .set({ report: { ...run.report, adjustments: [...(run.report.adjustments ?? []), audit] } })
      .where(eq(ontImports.id, run.id));
    await tx
      .update(ontCatalogs)
      .set({ baseline: updated.baseline, updatedAt: new Date() })
      .where(scope);
    await tx
      .update(ontModels)
      .set({ draft: updated.draft, revision })
      .where(and(eq(ontModels.space, space), eq(ontModels.id, modelId)));
    return { revision, applied: fields.length };
  });
}
