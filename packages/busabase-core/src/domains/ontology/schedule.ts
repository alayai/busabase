import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";
import type { DbInstance } from "../../db";
import type { Owner } from "./extraction";
import { configured, hash, unavailable } from "./connectors";
import { sourceFor } from "./assertions";
import { ontJobs as jobs } from "./schema";
import { syncDocuments } from "./wk-sync";
import { lockCurrentGrant } from "./team";

export async function schedule(
  db: DbInstance,
  o: Owner,
  source: string,
  action: string,
  minutes?: number,
) {
  const fingerprint = hash(["schedule", o, source]);
  const scope = and(
    eq(jobs.space, o.space),
    eq(jobs.modelId, o.modelId),
    eq(jobs.actor, o.actor),
    eq(jobs.kind, "wk-clock"),
    eq(jobs.fingerprint, fingerprint),
  );
  const row = await sourceFor(db, o.modelId, source);
  if (configured(row).kind !== "weknora") return unavailable("BAD_SOURCE");
  if (action === "wk-sync-schedule") {
    if (minutes === undefined) return unavailable("BAD_INTERVAL");
    const state = minutes ? "queued" : "cancelled",
      input = { source, minutes, signature: hash(row.config) };
    const until = new Date(Date.now() + minutes * 60000);
    await db.transaction(async (tx) => {
      const conn = tx as unknown as DbInstance;
      await lockCurrentGrant(conn);
      await sourceFor(conn, o.modelId, source, true);
      await tx
        .insert(jobs)
        .values({
          ...o,
          id: crypto.randomUUID(),
          kind: "wk-clock",
          version: 1,
          fingerprint,
          state,
          input,
          until,
        })
        .onConflictDoUpdate({
          target: [jobs.space, jobs.modelId, jobs.fingerprint],
          set: { state, input, until, updatedAt: new Date(), outcome: {} },
        });
    });
  }
  if (action === "wk-sync-tick") {
    const [clock] = await db
      .select()
      .from(jobs)
      .where(and(scope, eq(jobs.state, "queued"), sql`${jobs.until}<=now()`))
      .for("update", { skipLocked: true });
    if (!clock || !clock.until) return { state: "idle" };
    if (clock.input.signature !== hash(row.config)) return unavailable("SOURCE_CHANGED");
    const job = await syncDocuments(
      db,
      o,
      "wk-sync-start",
      source,
      undefined,
      "clock-" + clock.until.getTime(),
    );
    await db
      .update(jobs)
      .set({
        until: new Date(Date.now() + Number(clock.input.minutes) * 60000),
        updatedAt: new Date(),
        outcome: { job: job?.id },
      })
      .where(and(scope, eq(jobs.state, "queued"), sql`${jobs.until}<=now()`));
    return { state: "queued" };
  }
  const [clock] = await db.select().from(jobs).where(scope);
  const [last] = await db
    .select({
      id: jobs.id,
      state: jobs.state,
      at: jobs.updatedAt,
      counts: sql<unknown>`${jobs.outcome}->'counts'`,
    })
    .from(jobs)
    .where(
      and(
        eq(jobs.space, o.space),
        eq(jobs.modelId, o.modelId),
        eq(jobs.actor, o.actor),
        eq(jobs.kind, "wk-sync"),
        sql`${jobs.input}->>'source'=${source}`,
        sql`(${jobs.state}='failed' or (${jobs.state}='done' and jsonb_array_length(coalesce(${jobs.outcome}->'changes','[]'::jsonb))>0))`,
      ),
    )
    .orderBy(desc(jobs.updatedAt))
    .limit(1);
  return {
    minutes: clock?.state === "queued" ? clock.input.minutes : 0,
    next: clock?.state === "queued" ? clock.until : null,
    last,
  };
}
