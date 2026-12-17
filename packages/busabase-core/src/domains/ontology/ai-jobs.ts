import "server-only";
import { and, desc, eq, inArray, lt, or, sql } from "drizzle-orm";
import type { DbInstance } from "../../db";
import { openPayload, sealPayload } from "./connection-secret";
import { hash, message, unavailable } from "./connectors";
import type { Owner } from "./extraction";
import { fail } from "./merge";
import { ontJobs as jobs } from "./schema";
import { assertCurrent } from "./team";

type Job = typeof jobs.$inferSelect;
const context = (o: Owner, id: string) =>
  JSON.stringify(["ai-task-v1", o.space, o.modelId, o.actor, id]);
const scope = (o: Owner) =>
  and(
    eq(jobs.space, o.space),
    eq(jobs.modelId, o.modelId),
    eq(jobs.actor, o.actor),
    eq(jobs.kind, "model"),
  );
const clear = { lease: null, until: null };
function summary(job: Job) {
  return {
    id: job.id,
    state: job.state,
    stage: job.checkpoint,
    attempt: job.attempt,
    reclaimable:job.state==="running"&&!!job.until&&job.until.getTime()<Date.now(),
    revision: job.version,
    createdAt: job.createdAt,
    error: job.outcome.error,
    run: job.outcome.run,
  };
}
export async function enqueue(
  db: DbInstance,
  o: Owner,
  revision: number,
  key: string,
  sources: string[],
  payload: object,
) {
  const id = crypto.randomUUID(),
    fingerprint = hash(["ai", o, revision, key]),
    signature = hash(payload);
  const sealed = sealPayload(payload, context(o, id));
  await db
    .insert(jobs)
    .values({
      ...o,
      id,
      version: revision,
      kind: "model",
      fingerprint,
      input: { sealed, sources, signature },
    })
    .onConflictDoNothing();
  const [job] = await db
    .select()
    .from(jobs)
    .where(and(scope(o), eq(jobs.fingerprint, fingerprint)));
  if (!job || job.input.signature !== signature) fail("任务标识已用于不同需求");
  return summary(job);
}
export async function modelTasks(db: DbInstance, o: Owner) {
  const rows = await db
    .select()
    .from(jobs)
    .where(scope(o))
    .orderBy(desc(sql`${jobs.state} in ('queued','running')`), desc(jobs.createdAt))
    .limit(20);
  return rows.map(summary);
}
export type JobLease = {
  signal: AbortSignal;
  progress: () => Promise<void>;
  complete: (tx: DbInstance, run: string) => Promise<void>;
};
export async function modelTask(
  db: DbInstance,
  o: Owner,
  id: string,
  action: string,
  revision: number,
  work: (payload: unknown, lease: JobLease) => Promise<unknown>,
) {
  const where = and(scope(o), eq(jobs.id, id));
  async function current() {
    const [job] = await db.select().from(jobs).where(where);
    if (!job) fail("找不到建模任务");
    return summary(job);
  }
  if (action === "ai-cancel") {
    await db
      .update(jobs)
      .set({
        ...clear,
        state: "cancelled",
        updatedAt: new Date(),
        input: sql`${jobs.input}-'sealed'`,
      })
      .where(and(where, inArray(jobs.state, ["queued", "running", "failed"])));
    return current();
  }
  if (action === "ai-retry") {
    const [retried] = await db
      .update(jobs)
      .set({ ...clear, state: "queued", outcome: {}, checkpoint: 0, updatedAt: new Date() })
      .where(
        and(
          where,
          eq(jobs.version, revision),
          eq(jobs.state, "failed"),
          sql`${jobs.input} ? 'sealed'`,
        ),
      )
      .returning();
    if (!retried) fail("任务已失效，请重新提交");
    return summary(retried);
  }
  const token = crypto.randomUUID();
  const [job] = await db
    .update(jobs)
    .set({
      state: "running",
      checkpoint: 1,
      lease: token,
      until: sql`now()+interval '6 minutes'`,
      updatedAt: new Date(),
      attempt: sql`${jobs.attempt}+1`,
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
    eq(jobs.lease, token),
    eq(jobs.state, "running"),
    sql`${jobs.until}>now()`,
  );
  const controller = new AbortController();
  let checking = false;
  const timer = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      await assertCurrent();
      const [own] = await db.select({ id: jobs.id }).from(jobs).where(held);
      if (!own) controller.abort();
    } catch {
      controller.abort();
    } finally {
      checking = false;
    }
  }, 1000);
  try {
    if (job.version !== revision) unavailable("VERSION_CHANGED");
    const payload = openPayload(String(job.input.sealed), context(o, id));
    await work(payload, {
      signal: controller.signal,
      progress: async () => {
        const [live] = await db
          .update(jobs)
          .set({ checkpoint: 2, updatedAt: new Date() })
          .where(held)
          .returning();
        if (!live) unavailable("LEASE_LOST");
      },
      complete: async (tx, run) => {
        await assertCurrent();
        const [saved] = await tx
          .update(jobs)
          .set({
            ...clear,
            state: "done",
            checkpoint: 3,
            outcome: { run },
            updatedAt: new Date(),
            input: sql`${jobs.input}-'sealed'`,
          })
          .where(held)
          .returning();
        if (!saved) unavailable("LEASE_LOST");
      },
    });
  } catch (error) {
    await db
      .update(jobs)
      .set({ ...clear, state: "failed", updatedAt: new Date(), outcome: { error: message(error) } })
      .where(held);
  } finally {
    clearInterval(timer);
  }
  return current();
}
