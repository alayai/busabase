import "server-only";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { DbInstance } from "../../db";
import { assertNodePermission } from "../../logic/node-acl";
import { activeModel, sourceFor } from "./assertions";
import { hash, locate, message, readSegment, unavailable } from "./connectors";
import { type Evidence, suggest, type Template, templateSchema } from "./knowledge";
import { fail } from "./merge";
import { lockCurrentGrant } from "./team";
import { ontCandidates as candidates, ontJobs as jobs, ontModels } from "./schema";

export type Owner = { space: string; modelId: string; actor: string };
type Job = typeof jobs.$inferSelect;
function scope(o: Owner) {
  return and(eq(jobs.space, o.space), eq(jobs.actor, o.actor), eq(jobs.modelId, o.modelId),eq(jobs.kind,"extract"));
}
function summary(j: Job) {
  return {
    id: j.id,
    state: j.state,
    version: j.version,
    attempt: j.attempt,
    checkpoint: j.checkpoint,
    until: j.until,
    source: j.input.source,
    warnings: j.outcome.warnings ?? [],
    error: j.outcome.error,
    createdAt: j.createdAt,
  };
}
export async function listJobs(db: DbInstance, o: Owner) {
  const items = await db
    .select()
    .from(jobs)
    .where(scope(o))
    .orderBy(desc(sql`${jobs.state} in ('queued','running')`), desc(jobs.createdAt))
    .limit(20);
  return items.map(summary);
}
export async function startExtraction(
  db: DbInstance,
  o: Owner,
  source: string,
  t: Template,
  version: number,
  requestKey?: string,
) {
  const { modelId } = o;
  const s = await sourceFor(db, modelId, source);
  const { body, rows } = await activeModel(db, modelId, version);
  if (
    !["doc", "weknora"].includes(s.kind) ||
    !t.predicates.every((p) => body.relations.some((r) => r.id === p))
  )
    fail("请选择已发布的关系及文档来源");
  if (requestKey) {
    const fingerprint = hash([o, version, source, t, requestKey]);
    await db
      .insert(jobs)
      .values({
        ...o,
        id: crypto.randomUUID(),
        version,
        kind: "extract",
        fingerprint,
        input: { source, t },
      })
      .onConflictDoNothing();
    const [item] = await db
      .select()
      .from(jobs)
      .where(and(scope(o), eq(jobs.fingerprint, fingerprint)));
    return summary(item);
  }
  const guard = async () => {
    await sourceFor(db, modelId, source);
  };
  const { targets, warnings } = await locate(s, t, guard);
  const samples = [];
  for (const target of targets.slice(0, 2)) {
    await guard();
    const part = await readSegment(s, target);
    const { output, truncated } = suggest(body, rows, { ...part, hints: target.hints }, t);
    const start = Math.max(0, (output[0]?.start ?? 0) - 120);
    const text = part.text.slice(start, start + 2400);
    samples.push({
      document: target.document,
      chunk: target.chunk,
      method: target.method,
      text,
      start,
      matches: output.filter((x) => x.start >= start && x.end <= start + text.length).slice(0, 12),
      truncated:
        target.truncated || truncated || text.length < part.text.length || output.length > 12,
    });
  }
  await guard();
  return { samples, warnings, total: targets.length };
}
export async function runJob(
  db: DbInstance,
  o: Owner,
  id: string,
  command: "job-step" | "job-cancel" | "job-retry",
) {
  const where = and(scope(o), eq(jobs.id, id));
  const clear = { lease: null, until: null, updatedAt: new Date() };
  async function current() {
    const [j] = await db.select().from(jobs).where(where);
    if (!j) fail("任务不存在");
    return summary(j);
  }
  if (command !== "job-step") {
    const cancel = command === "job-cancel";
    await db
      .update(jobs)
      .set({ ...clear, state: cancel ? "cancelled" : "queued" })
      .where(
        and(
          where,
          inArray(jobs.state, cancel ? ["queued", "running", "failed"] : ["failed", "cancelled"]),
        ),
      );
    return current();
  }
  const lease = crypto.randomUUID();
  const [job] = await db
    .update(jobs)
    .set({
      lease,
      until: sql`now()+interval '90 seconds'`,
      state: "running",
      attempt: sql`${jobs.attempt}+1`,
      updatedAt: new Date(),
    })
    .where(
      and(
        where,
        or(eq(jobs.state, "queued"), and(eq(jobs.state, "running"), lt(jobs.until, sql`now()`))),
      ),
    )
    .returning();
  if (!job) return current();
  const held = and(
    where,
    eq(jobs.lease, lease),
    eq(jobs.state, "running"),
    sql`${jobs.until}>now()`,
  );
  const { modelId, space } = o;
  try {
    const sourceId = String(job.input.source),
      t = templateSchema.parse(job.input.t);
    const guard = async () => {
      await assertNodePermission(modelId, "write");
      if (!(await db.select({ id: jobs.id }).from(jobs).where(held)).length)
        unavailable("LEASE_LOST");
      await sourceFor(db, modelId, sourceId);
    };
    const { body, rows } = await activeModel(db, modelId, job.version);
    const s = await sourceFor(db, modelId, sourceId);
    // Keep only locators across batches, never remote entity names, excerpts or response bodies.
    let plan = job.input.plan as
      | { document: string; chunk: string; method: string; truncated: boolean }[]
      | undefined;
    let warnings = (job.outcome.warnings ?? []) as string[];
    if (!plan) {
      const result = await locate(s, t, guard);
      plan = result.targets.map(({ document, chunk, method, truncated }) => ({
        document,
        chunk,
        method,
        truncated,
      }));
      warnings = result.warnings;
    }
    const target = plan[job.checkpoint];
    const batch: (typeof candidates.$inferInsert)[] = [];
    if (target) {
      await guard();
      const part = await readSegment(s, target);
      const found = suggest(body, rows, part, t);
      if (found.truncated && !warnings.includes("TRUNCATED")) warnings.push("TRUNCATED");
      for (const { claim, start, end } of found.output) {
        const evidence: Evidence = {
          ...target,
          revision: part.revision,
          hash: hash(part.text),
          start,
          end,
          offset: part.offset,
          template: hash(["rules-v1", t]),
        };
        const fingerprint = hash([
          job.version,
          sourceId,
          part.document,
          part.chunk,
          evidence.hash,
          part.revision,
          start,
          end,
          claim.predicate,
          claim.polarity,
        ]);
        batch.push({
          id: crypto.randomUUID(),
          modelId,
          space,
          sourceId,
          jobId: id,
          version: job.version,
          claim,
          evidence,
          fingerprint,
        });
      }
    }
    const checkpoint = job.checkpoint + Number(!!target);
    const state = checkpoint >= plan.length ? "done" : "queued";
    await db.transaction(async (tx) => {
      await lockCurrentGrant(tx as unknown as DbInstance);
      const [m] = await tx
        .select({id:ontModels.id})
        .from(ontModels)
        .where(and(eq(ontModels.space, space),eq(ontModels.id, modelId),eq(ontModels.active, job.version)))
        .for("share");
      if (!m) unavailable("VERSION_CHANGED");
      // Take the source lock before the job lock, in the same order as source-toggle.
      await sourceFor(tx as unknown as DbInstance, modelId, sourceId, true);
      // A cancelled or superseded worker must never write candidates or advance the checkpoint.
      const [own] = await tx
        .update(jobs)
        .set({
          ...clear,
          updatedAt: new Date(),
          state,
          checkpoint,
          input: { source: sourceId, t, plan },
          outcome: { warnings },
        })
        .where(held)
        .returning();
      if (!own) return;
      if (batch.length) await tx.insert(candidates).values(batch).onConflictDoNothing();
    });
  } catch (e) {
    await db
      .update(jobs)
      .set({ ...clear, state: "failed", outcome: { ...job.outcome, error: message(e) } })
      .where(held);
  }
  return current();
}
