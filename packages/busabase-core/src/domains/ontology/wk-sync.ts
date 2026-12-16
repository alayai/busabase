import "server-only";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { DbInstance } from "../../db";
import { assertNodePermission } from "../../logic/node-acl";
import { sourceFor } from "./assertions";
import { browseWk, configured, hash, message, probeKnowledge, unavailable } from "./connectors";
import type { Owner } from "./extraction";
import { fail } from "./merge";
import { ontJobs as jobs } from "./schema";
import { assertCurrent, lockCurrentGrant } from "./team";
import { compareBlocks, type BlockStamp, type DocumentStamp, type BlockChange } from "./wk-delta";
import { wkPageSize } from "./weknora-browser";

type Job = typeof jobs.$inferSelect;
type Scan = {
  phase: "list" | "chunks" | "confirm" | "done";
  page: number;
  cursor: number;
  docs: DocumentStamp[];
  total?: number;
  blocks: BlockStamp[];
  blockTotal?: number;
  blockStart: number;
  watermark?: string;
  previous?: string;
};
const empty = (): Scan => ({
  phase: "list",
  page: 1,
  cursor: 0,
  docs: [],
  blocks: [],
  blockStart: 0,
});
const group = (o: Owner, source: string) =>
  and(
    eq(jobs.space, o.space),
    eq(jobs.modelId, o.modelId),
    eq(jobs.actor, o.actor),
    eq(jobs.kind, "wk-sync"),
    sql`${jobs.input}->>'source'=${source}`,
  );
const enabled = or(
  eq(jobs.state, "queued"),
  and(eq(jobs.state, "running"), lt(jobs.until, sql`now()`)),
);
const clear = { lease: null, until: null };
const scanOf = (job: Job) => job.input.scan as Scan;
export async function completedScan(db:DbInstance,o:Owner,source:string,id:string){
  const [job]=await db.select().from(jobs).where(group(o,source)).orderBy(desc(jobs.createdAt)).limit(1);
  if(!job||job.id!==id||job.state!=="done"||scanOf(job).phase!=="done")fail("请刷新并使用最新完成的同步任务");
  if(job.input.signature!==hash((await sourceFor(db,o.modelId,source)).config))fail("来源已更改，请重新同步");
  return scanOf(job);
}
function summary(job: Job) {
  const scan = scanOf(job);
  return {
    id: job.id,
    state: job.state,
    checkpoint: job.checkpoint,
    attempt: job.attempt,
    phase: scan.phase,
    page: scan.page,
    documents: scan.docs.length,
    completed: scan.cursor,
    blocks: scan.blocks.length,
    watermark: scan.watermark,
    updatedAt: job.updatedAt,
    error: job.outcome.error,
    counts: job.outcome.counts,
    changes: job.state === "done" ? (job.outcome.changes as BlockChange[]) : [],
  };
}
export async function syncDocuments(
  db: DbInstance,
  o: Owner,
  action: string,
  source: string,
  jobId?: string,
  key?: string,
) {
  const scope = group(o, source);
  const guard = async () => {
    await assertNodePermission(o.modelId, "write");
    const row = await sourceFor(db, o.modelId, source);
    const profile = configured(row);
    if (profile.kind !== "weknora") return unavailable("BAD_SOURCE");
    return { profile, signature: hash(row.config) };
  };
  const { profile, signature } = await guard();
  if (action === "wk-sync-status" || action === "wk-sync-start") {
    await probeKnowledge(profile);
    await guard();
    if (action === "wk-sync-status") {
      const [latest] = await db
        .select()
        .from(jobs)
        .where(scope)
        .orderBy(desc(jobs.createdAt))
        .limit(1);
      return latest ? summary(latest) : null;
    }
    if (!key) fail("需要同步请求标识");
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${hash(["sync", o, source])},0))`,
      );
      await sourceFor(tx as unknown as DbInstance, o.modelId, source, true);
      const fingerprint = hash(["wk-sync", o, source, key]);
      const [existing] = await tx
        .select()
        .from(jobs)
        .where(
          and(
            scope,
            or(eq(jobs.fingerprint, fingerprint), inArray(jobs.state, ["queued", "running"])),
          ),
        )
        .orderBy(desc(jobs.createdAt))
        .limit(1);
      if (existing) return summary(existing);
      const [last] = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(and(scope, eq(jobs.state, "done")))
        .orderBy(desc(jobs.createdAt))
        .limit(1);
      const [job] = await tx
        .insert(jobs)
        .values({
          ...o,
          id: crypto.randomUUID(),
          kind: "wk-sync",
          version: 1,
          fingerprint,
          input: { source, signature, scan: { ...empty(), previous: last?.id } },
        })
        .returning();
      return summary(job);
    });
  }
  if (!jobId) fail("请选择同步任务");
  const where = and(scope, eq(jobs.id, jobId));
  async function current() {
    const [job] = await db.select().from(jobs).where(where);
    if (!job) fail("同步任务不存在");
    return summary(job);
  }
  if (action === "wk-sync-cancel") {
    await db
      .update(jobs)
      .set({ ...clear, state: "cancelled", updatedAt: new Date() })
      .where(and(where, inArray(jobs.state, ["queued", "running", "failed"])));
    return current();
  }
  if (action === "wk-sync-retry") {
    return db.transaction(async (tx) => {
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${hash(["sync", o, source])},0))`,
      );
      const [latest] = await tx
        .select()
        .from(jobs)
        .where(scope)
        .orderBy(desc(jobs.createdAt))
        .limit(1);
      if (
        !latest ||
        latest.id !== jobId ||
        latest.state !== "failed" ||
        latest.input.signature !== signature
      )
        fail("请启动新的同步");
      const reset = latest.outcome.error === "SOURCE_CHANGED";
      const [queued] = await tx
        .update(jobs)
        .set({
          state: "queued",
          outcome: {},
          updatedAt: new Date(),
          ...(reset
            ? {
                checkpoint: 0,
                input: { ...latest.input, scan: { ...empty(), previous: scanOf(latest).previous } },
              }
            : {}),
        })
        .where(and(where, eq(jobs.state, "failed")))
        .returning();
      if (!queued) fail("任务已更新");
      return summary(queued);
    });
  }
  if (action !== "wk-sync-step") fail("同步操作无效");
  const token = crypto.randomUUID();
  const [job] = await db
    .update(jobs)
    .set({
      lease: token,
      state: "running",
      attempt: sql`${jobs.attempt}+1`,
      until: sql`now()+interval '90 seconds'`,
      updatedAt: new Date(),
    })
    .where(and(where, enabled))
    .returning();
  if (!job) return current();
  const held = and(
    where,
    eq(jobs.lease, token),
    eq(jobs.state, "running"),
    sql`${jobs.until}>now()`,
  );
  try {
    if (job.input.signature !== signature) unavailable("SOURCE_CHANGED");
    await probeKnowledge(profile);
    const scan = scanOf(job);
    let outcome: Record<string, unknown> = {};
    if (scan.phase === "chunks") {
      const doc = scan.docs[scan.cursor];
      const response = await browseWk(profile, scan.page, "", doc.id, true);
      if (!("document" in response) || hash(response.document) !== doc.digest)
        return unavailable("SOURCE_CHANGED");
      if (scan.blockTotal !== undefined && scan.blockTotal !== response.total)
        unavailable("SOURCE_CHANGED");
      scan.blockTotal = response.total;
      if (scan.blocks.length + response.items.length > 10000) unavailable("PROFILE_LIMIT");
      for (const block of response.items) {
        if (!("revision" in block) || !block.digest) return unavailable("BAD_CONTRACT");
        scan.blocks.push({
          document: doc.id,
          chunk: block.id,
          index: block.index,
          revision: block.revision,
          digest: block.digest,
          ready: block.ready,
        });
      }
      if (response.more) scan.page++;
      else {
        const batch = scan.blocks.slice(scan.blockStart);
        if (
          new Set(batch.map((b) => b.chunk)).size !== response.total ||
          batch.length !== response.total
        )
          unavailable("SOURCE_CHANGED");
        scan.cursor++;
        scan.page = 1;
        scan.blockStart = scan.blocks.length;
        delete scan.blockTotal;
      }
    } else {
      const result = await browseWk(profile, scan.page, "");
      if (result.total > 1000) unavailable("PROFILE_LIMIT");
      if (scan.total !== undefined && scan.total !== result.total) unavailable("SOURCE_CHANGED");
      scan.total = result.total;
      const docs = result.items.map((doc) => ({ id: doc.id, ready: doc.ready, digest: hash(doc) }));
      if (scan.phase === "list") {
        scan.docs.push(...docs);
        for (const d of result.items)
          if (
            "updatedAt" in d &&
            d.updatedAt &&
            (!scan.watermark || Date.parse(d.updatedAt) > Date.parse(scan.watermark))
          )
            scan.watermark = d.updatedAt;
      } else {
        const start = (scan.page - 1) * wkPageSize;
        if (hash(docs) !== hash(scan.docs.slice(start, start + wkPageSize)))
          unavailable("SOURCE_CHANGED");
      }
      if (result.more) scan.page++;
      else {
        if (
          scan.docs.length !== result.total ||
          new Set(scan.docs.map((d) => d.id)).size !== result.total
        )
          unavailable("SOURCE_CHANGED");
        scan.phase = scan.phase === "list" ? "chunks" : "done";
        scan.page = 1;
      }
    }
    if (scan.phase === "chunks") {
      while (scan.cursor < scan.docs.length && !scan.docs[scan.cursor].ready) scan.cursor++;
      if (scan.cursor === scan.docs.length) scan.phase = "confirm";
    }
    const done = scan.phase === "done";
    if (done) {
      const [last] = scan.previous
        ? await db
            .select()
            .from(jobs)
            .where(and(scope, eq(jobs.id, scan.previous), eq(jobs.state, "done")))
        : [];
      if (scan.previous && !last) unavailable("SOURCE_CHANGED");
      outcome = compareBlocks(last ? scanOf(last).blocks : [], scan.blocks, scan.docs);
    }
    await assertCurrent();
    await db.transaction(async (tx) => {
      await lockCurrentGrant(tx as unknown as DbInstance);
      const live = await sourceFor(tx as unknown as DbInstance, o.modelId, source, true);
      if (hash(live.config) !== signature) unavailable("SOURCE_CHANGED");
      await tx
        .update(jobs)
        .set({
          ...clear,
          state: done ? "done" : "queued",
          updatedAt: new Date(),
          checkpoint: job.checkpoint + 1,
          input: { source, signature, scan },
          outcome,
        })
        .where(held);
    });
  } catch (e) {
    await db
      .update(jobs)
      .set({ ...clear, state: "failed", outcome: { error: message(e) }, updatedAt: new Date() })
      .where(held);
  }
  return current();
}
