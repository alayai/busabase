import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getContextSpaceId, runWithBusabaseContext, runWithSearchDatabase } from "../../context";
import { type DbInstance, getDb } from "../../db";
import { busabaseChangeRequests as requests } from "../../db/schema";
import { ensureReady } from "../../logic/seed";
import type { Model, Row } from "./model";
import {
  ontAudit as audit,
  ontMembers as members,
  ontCandidates,
  ontJobs,
  ontModels,
  ontQueryRuns,
  ontSources,
  ontSessions as sessions,
} from "./schema";

export const teamMode = () => process.env.ONTOLOGY_TEAM === "1";
export const hashId = (s: string) => createHash("sha256").update(s).digest("hex");
export const roles = [
  "admin",
  "reader",
  "modeler",
  "reviewer",
  "source",
  "record",
  "export",
  "agent",
] as const;
type Member = typeof members.$inferSelect;
const permissions = new AsyncLocalStorage<Member>();
const grants = z.array(z.string().min(1).max(150)).max(500);
const memberSchema = z.object({
  space: z.string().regex(/^team-[a-z0-9-]{1,48}$/),
  subject: z.string().min(1).max(160),
  roles: z.array(z.enum(roles)).max(8),
  models: grants,
  sources: grants,
  denied: grants,
});
export class TeamError extends Error {
  constructor(
    public status = 403,
    msg = "当前身份没有此项权限",
  ) {
    super(msg);
  }
}
function deny(): never {
  throw new TeamError();
}
export const can = (items: string[], id: string) => items.includes("*") || items.includes(id);
export const teamScope = () => permissions.getStore();
export const sourceAllowed = (id: string) =>
  !teamMode() || (!!teamScope() && can(teamScope()!.sources, id));
export const policyRevision = () => teamScope()?.revision ?? 0;
export const hasRole = (m: Member, role: string) => m.roles.includes(role);
export async function auditTeam(
  m: Pick<Member, "space" | "subject">,
  action: string,
  resource: string,
  decision: string,
  detail: Record<string, unknown> = {},
) {
  const trace = randomUUID();
  await (await getDb())
    .insert(audit)
    .values({
      id: trace,
      space: m.space,
      subject: m.subject,
      action: action.slice(0, 60),
      resource: resource.slice(0, 160),
      decision,
      detail,
    });
  return trace;
}
export async function bootstrap() {
  const config = process.env.ONTOLOGY_BOOTSTRAP;
  if (!config) return;
  const records = z.array(memberSchema).max(100).parse(JSON.parse(config));
  if (records.length) await (await getDb()).insert(members).values(records).onConflictDoNothing();
}
export async function member(subject: string, space: string) {
  const [m] = await (await getDb())
    .select()
    .from(members)
    .where(and(eq(members.subject, subject), eq(members.space, space)));
  if (!m || !m.roles.length) throw new TeamError(401, "请登录或联系空间管理员");
  return m;
}
export async function login(subject: string, space: string, seconds: number) {
  await bootstrap();
  const m = await member(subject, space);
  if (m.roles.includes("agent")) deny();
  const token = randomUUID() + randomUUID();
  await (await getDb())
    .insert(sessions)
    .values({
      id: hashId(token),
      space,
      subject,
      revision: m.revision,
      expires: new Date(Date.now() + Math.min(3600, seconds) * 1000),
    });
  await auditTeam(m, "login", space, "allow");
  return token;
}
export async function session(token: string) {
  const [s] = await (await getDb())
    .select()
    .from(sessions)
    .where(and(eq(sessions.id, hashId(token)), gt(sessions.expires, new Date())));
  if (!s) throw new TeamError(401, "请重新登录");
  const m = await member(s.subject, s.space);
  if (s.revision !== m.revision) throw new TeamError(401, "权限已更新，请重新登录");
  return m;
}
export async function logout(token: string) {
  const [s] = await (await getDb())
    .delete(sessions)
    .where(eq(sessions.id, hashId(token)))
    .returning();
  if (s) await auditTeam(s, "logout", s.space, "allow");
}
export async function assertCurrent() {
  if (!teamMode()) return;
  const m = teamScope();
  if (
    !m ||
    m.space !== getContextSpaceId() ||
    (await member(m.subject, m.space)).revision !== m.revision
  )
    deny();
}

// Serialize the final authorization check with team-grant. If a revocation
// committed during the operation, roll back its writes before releasing them.
export async function lockCurrentGrant(tx: DbInstance, m = teamScope()) {
  if (!teamMode()) return;
  if (!m) deny();
  const [current] = await tx.select({ revision: members.revision }).from(members)
    .where(and(eq(members.space, m.space), eq(members.subject, m.subject)))
    .for("share");
  if (!current || current.revision !== m.revision) deny();
}
export function restrictRows(m: Model, rows: Row[]) {
  const access = teamScope();
  if (!access?.denied.length) return rows;
  const denied = new Set(access.denied);
  const visible = rows.filter((r) => !denied.has(r.id) && !denied.has(r.concept));
  const ids = new Set(visible.map((r) => r.id));
  const rels = new Set(m.relations.map((r) => r.id));
  const allowed = new Set([...rels, ...m.concepts.flatMap((c) => c.props.map((p) => p.id))]);
  return visible.map((r) => ({
    ...r,
    values: Object.fromEntries(
      Object.entries(r.values)
        .filter(([k]) => allowed.has(k) && !denied.has(k))
        .map(([k, v]) => [
          k,
          !rels.has(k)
            ? v
            : Array.isArray(v)
              ? v.filter((x) => ids.has(x))
              : ids.has(String(v))
                ? v
                : null,
        ]),
    ),
  }));
}
export function assertColumns(m: Model) {
  const denied = teamScope()?.denied;
  if (!denied?.length) return;
  if (
    m.concepts.some((c) => denied.includes(c.id) || c.props.some((p) => denied.includes(p.id))) ||
    m.relations.some((r) => denied.includes(r.id))
  )
    throw new TeamError(403, "本体包含受限字段，已停止计算");
}
async function manage(m: Member, action: string, raw: Record<string, unknown>) {
  const db = await getDb();
  if (action === "team-me")
    return { space: m.space, subject: m.subject, roles: m.roles, revision: m.revision };
  if (!hasRole(m, "admin")) deny();
  if (action === "team-list") {
    const people = await db.select().from(members).where(eq(members.space, m.space));
    const events = await db
      .select()
      .from(audit)
      .where(eq(audit.space, m.space))
      .orderBy(desc(audit.createdAt))
      .limit(100);
    const models = await db
      .select({ id: ontModels.id, name: ontModels.namespace })
      .from(ontModels)
      .where(eq(ontModels.space, m.space));
    const sources = await db
      .select({ id: ontSources.id, name: ontSources.name })
      .from(ontSources)
      .where(eq(ontSources.space, m.space));
    return { people, events, models, sources };
  }
  if (action !== "team-grant") deny();
  const next = memberSchema.parse({ ...raw, space: m.space });
  if (next.subject === m.subject || (next.roles.includes("agent") && next.roles.length !== 1))
    deny();
  const condition = and(eq(members.space, m.space), eq(members.subject, next.subject));
  await db.transaction(async (tx) => {
    await lockCurrentGrant(tx as unknown as DbInstance, m);
    const [old] = await tx.select().from(members).where(condition).for("update");
    if ((old?.revision ?? 0) !== raw.revision) throw new TeamError(409, "成员权限已更新，请刷新");
    if (old)
      await tx
        .update(members)
        .set({ ...next, revision: old.revision + 1, updated: new Date() })
        .where(condition);
    else await tx.insert(members).values(next);
    await tx
      .delete(sessions)
      .where(and(eq(sessions.space, m.space), eq(sessions.subject, next.subject)));
    await tx
      .update(ontJobs)
      .set({ state: "cancelled", until: null, lease: null, input:sql`${ontJobs.input}-'sealed'` })
      .where(
        and(
          eq(ontJobs.space, m.space),
          eq(ontJobs.actor, next.subject),
          inArray(ontJobs.state, ["queued", "running"]),
        ),
      );
    await tx
      .update(ontQueryRuns)
      .set({ state: "invalidated" })
      .where(
        and(
          eq(ontQueryRuns.space, m.space),
          eq(ontQueryRuns.actor, next.subject),
          inArray(ontQueryRuns.state, ["planned", "executing"]),
        ),
      );
    await tx
      .insert(audit)
      .values({
        id: randomUUID(),
        space: m.space,
        subject: m.subject,
        action,
        resource: next.subject,
        decision: "allow",
        detail: {
          roles: next.roles,
          models: next.models,
          sources: next.sources,
          denied: next.denied,
        },
      });
  });
  return { ok: true };
}
const permits: Record<string, string[]> = {
  modeler: [
    "wk-sync-clock","wk-sync-tick","wk-sync-schedule",
    "create",
    "save",
    "check",
    "provision",
    "submit",
    "withdraw",
    "archive",
    "unarchive",
    "metric-preview",
    "import-preview",
    "ai-preview",
    "wk-documents","wk-chunks","wk-preview","ai-recheck",
    "wk-sync-start","wk-sync-status","wk-sync-step","wk-sync-retry","wk-sync-cancel","wk-sync-impact","wk-sync-apply",
    "ai-queue","ai-step","ai-result","ai-jobs","ai-retry","ai-cancel",
    "base-page",
    "ai-history",
    "ai-context",
    "import-apply",
    "import-cancel",
    "catalog-scan",
    "file",
    "reconcile",
    "extract-run",
    "extract-preview",
    "job-step",
    "job-cancel",
    "job-retry",
    "candidate-decide",
  ],
  reviewer: ["reject", "publish", "restore", "candidate-approve", "metric-certify", "ai-history", "ai-context","ai-recheck"],
  source: ["pg-controls","pg-grant","doc-create", "source-add", "source-toggle", "source-probe", "auto-databases"],
  record: ["write", "delete"],
  export: ["export-model", "export-draft"],
  reader: ["query-catalog", "query-plan", "query-execute", "query-cancel", "query-ask", "download"],
  agent: ["query-catalog", "query-plan", "query-ask"],
};
export async function teamRequest<T>(
  m: Member,
  input: unknown,
  work: () => Promise<T>,
  agent = false,
): Promise<unknown> {
  const raw = z.record(z.string(), z.unknown()).parse(input);
  const action = String(raw.action),
    id = String(raw.id ?? "");
  const role = (r: string) => hasRole(m, r);
  const elevated = role("modeler") || role("reviewer");
  const read = elevated || role("reader") || role("record");
  const operational = elevated || role("source");
  if (agent !== role("agent")) deny();
  const db = await getDb();
  try {
    if (action.startsWith("team-")) {
      if (action === "team-grant" && process.env.ONTOLOGY_READ_ONLY === "1") deny();
      const result = await manage(m, action, raw);
      if ((await member(m.subject, m.space)).revision !== m.revision) deny();
      return result;
    }
    if (action !== "list" && action !== "create" && (!id || !can(m.models, id))) deny();
    if (id && !["list", "create"].includes(action)) {
      const [visible] = await db
        .select({ id: ontModels.id })
        .from(ontModels)
        .where(and(eq(ontModels.space, m.space), eq(ontModels.id, id)));
      if (!visible) throw new TeamError(404, "资源不可用");
    }
    if (action === "create" && !m.models.includes("*")) deny();
    const allowed =
      action === "instance-page" ? read && !agent :
      action === "list" || action === "get"
        ? read || role("source")
        : action === "sources"
          ? operational
          : action === "candidates"
            ? elevated
            : permits.reader.includes(action)
              ? read || agent
              : m.roles.some((r) => permits[r]?.includes(action));
    if (!allowed) deny();
    if((action==="pg-grant"||action==="pg-controls")&&(!m.sources.includes("*")||!m.models.includes("*")))deny();
    if (action === "export-draft" && !(elevated && role("export"))) deny();
    if(action.startsWith("wk-sync-")&&(!m.models.includes("*")||!m.sources.includes("*")))deny();
    if (
      !m.models.includes("*") &&
      [
        "catalog-scan",
        "ai-preview",
        "wk-documents","wk-chunks","wk-preview","ai-recheck",
        "ai-queue","ai-step","ai-result","ai-jobs","ai-retry","ai-cancel",
        "base-page",
        "ai-history",
        "ai-context",
        "provision",
        "check",
        "metric-preview",
        "save",
        "create",
        "import-apply",
      ].includes(action)
    )
      deny();
    if (
      m.denied.length &&
      ![
        "list",
        "get",
        "instance-page",
        "query-catalog",
        "query-plan",
        "query-execute",
        "query-ask",
        "query-cancel",
      ].includes(action)
    )
      deny();
    if (action === "download" && !can(m.sources, String(raw.asset))) deny();
    if (raw.source && !can(m.sources, String(raw.source))) deny();
    if (["source-add", "auto-databases"].includes(action) && !can(m.sources, "*")) deny();
    if (
      action === "create" &&
      raw.draft &&
      typeof raw.draft === "object" &&
      "attachments" in raw.draft &&
      !m.sources.includes("*")
    )
      deny();
    if (
      ["doc-create", "file", "reconcile", "catalog-scan", "import-apply","ai-preview","ai-context","ai-history","base-page","ai-queue","ai-step","ai-result","ai-jobs","ai-retry","ai-cancel","wk-documents","wk-chunks","wk-preview","ai-recheck"].includes(action) &&
      !m.sources.includes("*")
    )
      deny();
    if (["publish", "reject", "candidate-approve", "withdraw"].includes(action)) {
      const [cr] = await db
        .select()
        .from(requests)
        .where(
          and(
            eq(requests.id, String(raw.cr)),
            eq(requests.spaceId, m.space),
            eq(requests.nodeId, id),
          ),
        );
      if (!cr || (cr.submittedBy === m.subject) !== (action === "withdraw"))
        throw new TeamError(403, "提交和复核必须由不同成员完成，撤回仅限提交人");
    }
    if (action.startsWith("candidate-")) {
      const [candidate] = await db
        .select()
        .from(ontCandidates)
        .where(
          and(
            eq(ontCandidates.space, m.space),
            eq(ontCandidates.modelId, id),
            eq(ontCandidates.id, String(raw.candidate)),
          ),
        );
      if (!candidate || !can(m.sources, candidate.sourceId)) deny();
    }
    if (
      process.env.ONTOLOGY_READ_ONLY === "1" &&
      ![
        "list",
        "get",
        "instance-page",
        "sources",
        "candidates",
        "query-catalog",
        "query-ask",
        "query-plan",
        "query-execute",
        "query-cancel",
        "download",
      ].includes(action)
    )
      throw new TeamError(409, "维护期间仅开放读取");
    // Lease-driven work must commit its claim before I/O. Those paths check
    // the grant inside each final checkpoint transaction instead.
    const transactional = ![
      "list","get","sources","candidates","instance-page","download","export-draft","export-model",
      "ai-step","job-step","wk-sync-step","wk-sync-status","ai-preview","ai-context","ai-history",
      "ai-recheck","ai-result","ai-jobs","wk-documents","wk-chunks","wk-preview","base-page",
      "extract-preview","source-probe","auto-databases","query-catalog","query-ask","query-plan",
      "query-execute","query-cancel","metric-preview",
    ].includes(action);
    const result = await permissions.run(m, () =>
      runWithBusabaseContext(
        {
          spaceId: m.space,
          actorId: m.subject,
          isSpaceManager: false,
          permissionLevel: elevated || role("source") || role("record") ? "write" : "read",
          permissionLevelIsCeiling: true,
        },
        async () => {
          await assertCurrent();
          if (transactional) {
            // Seed is cached per space. Never cache a root created inside a
            // user transaction that can still be rolled back.
            await ensureReady();
            return db.transaction(async (tx) => runWithSearchDatabase(tx, async () => {
              const value = await work();
              await lockCurrentGrant(tx as unknown as DbInstance);
              await auditTeam(m, action, id, "allow", {revision:m.revision});
              return value;
            }));
          }
          const value = await work();
          await assertCurrent();
          return value;
        },
      ),
    );
    if (!transactional) await auditTeam(m, action, id, "allow", { revision: m.revision });
    return result;
  } catch (e) {
    await auditTeam(m, action, id, "deny", { revision: m.revision });
    throw e;
  }
}
