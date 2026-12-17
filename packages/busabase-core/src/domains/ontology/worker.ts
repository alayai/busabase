import "server-only";
import { and, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { busabaseNodes as nodes } from "../../db/schema";
import { LOCAL_SPACE_ID, runWithLocalContext } from "../../context";
import { getDb } from "../../db";
import { CURRENT_USER_ID } from "../../logic/kernel";
import { assertNodePermission } from "../../logic/node-acl";
import { runJob } from "./extraction";
import { ontJobs as jobs } from "./schema";
import { member, TeamError, teamMode, teamRequest } from "./team";

// Dispatch only the requested tenant. runJob owns the compare-and-set lease and
// rechecks the source, version and lease before committing each checkpoint.
export async function dispatchExtraction(space: string, model?: string) {
  if (process.env.ONTOLOGY_READ_ONLY === "1") throw Error("READ_ONLY");
  const team = teamMode();
  if (
    team
      ? !/^team-[a-z0-9-]{1,48}$/.test(space)
      : space !== LOCAL_SPACE_ID || process.env.ONTOLOGY_LOCAL !== "1"
  )
    throw Error("SCOPE_DENIED");
  const db = await getDb();
  const eligible = or(
    eq(jobs.state, "queued"),
    and(eq(jobs.state, "running"), lt(jobs.until, sql`now()`)),
  );
  const [job] = await db
    .select({
      id: jobs.id,
      kind: jobs.kind,
      source:sql<string>`${jobs.input}->>'source'`,
      actor: jobs.actor,
      modelId: jobs.modelId,
      attempt: jobs.attempt,
      checkpoint: jobs.checkpoint,
    })
    .from(jobs)
    .innerJoin(nodes, and(eq(nodes.id, jobs.modelId), eq(nodes.spaceId, jobs.space),
      isNull(nodes.archivedAt), isNull(nodes.deletedAt)))
    .where(
      and(
        eq(jobs.space, space),
        inArray(jobs.kind, ["extract", "model","wk-sync","wk-clock"]),
        sql`(${jobs.kind}<>'wk-clock' or ${jobs.until}<=now())`,
        eligible,
        model ? eq(jobs.modelId, model) : undefined,
        team ? undefined : eq(jobs.actor, CURRENT_USER_ID),
      ),
    )
    .orderBy(jobs.updatedAt, jobs.id)
    .limit(1);
  if (!job) return "idle";
  const { actor, modelId, id } = job;
  const action = job.kind==="wk-clock"?"wk-sync-tick":job.kind === "model" ? "ai-step" : job.kind==="wk-sync"?"wk-sync-step":"job-step";
  const execute = async () => {
    await assertNodePermission(modelId, "write");
    if (job.kind !== "extract") {
      const { handle } = await import("./service");
      return handle({ action, id: modelId, job: id,...(job.kind.startsWith("wk-")?{source:job.source}:{}) });
    }
    return runJob(db, { space, actor, modelId }, id, "job-step");
  };
  try {
    const result = team
      ? await teamRequest(await member(actor, space), { action, id: modelId, job: id,source:job.source }, execute)
      : await runWithLocalContext({}, execute);
    return (result as { state: string }).state;
  } catch (error) {
    // Do not change a task taken over by another worker or already cancelled.
    const code = error instanceof Error && "code" in error ? error.code : undefined;
    const cancel = error instanceof TeamError ||
      ["FORBIDDEN", "NOT_FOUND", "UNAUTHORIZED"].includes(String(code));
    // Quarantine a broken job that failed before claiming its lease. The
    // matching attempt/checkpoint guard protects concurrent workers.
    await db
      .update(jobs)
      .set({ state: cancel ? "cancelled" : "failed", until: null, lease: null, updatedAt: new Date(),
        ...(cancel ? { input:sql`${jobs.input}-'sealed'` } : { outcome: {error:"DISPATCH_FAILED"} }) })
      .where(
        and(
          eq(jobs.id, id),
          eq(jobs.space, space),
          eq(jobs.actor, actor),
          eq(jobs.attempt, job.attempt),
          eq(jobs.checkpoint, job.checkpoint),
          eligible,
        ),
      );
    return cancel ? "cancelled" : "failed";
  }
}
