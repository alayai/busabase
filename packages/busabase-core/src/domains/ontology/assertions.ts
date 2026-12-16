import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { getContextSpaceId, resolveActorId } from "../../context";
import type { DbInstance } from "../../db";
import {
  type busabaseCommits as commits,
  busabaseNodes as nodes,
  busabaseOperations as ops,
  busabaseChangeRequests as requests,
  busabaseReviews as reviews,
} from "../../db/schema";
import { insertCommit } from "../../logic/commits";
import { CURRENT_USER_ID, id } from "../../logic/kernel";
import { assertNodePermission } from "../../logic/node-acl";
import {
  configured,
  evidenceText,
  hash,
  readSegment,
  unavailable,
  verifyEvidence,
} from "./connectors";
import { assertClaim, type Claim, identify, polarity, triple } from "./knowledge";
import { fail, inspect, inspectSummary } from "./merge";
import type { Model, Row } from "./model";
import {
  ontCandidates as candidates,
  ontAssertionSources,
  ontAssertions,
  ontDecisions,
  ontModels,
  ontSources,
  ontVersions,
} from "./schema";
import { assertColumns, assertCurrent, restrictRows, sourceAllowed, teamScope } from "./team";

export type Candidate = typeof candidates.$inferSelect;
type Operation = typeof ops.$inferSelect;
type Commit = typeof commits.$inferSelect;
export async function activeModel(
  db: DbInstance,
  modelId: string,
  version?: number,
  summary?: (m: Model) => boolean,
) {
  const space = getContextSpaceId();
  const [live] = await db
    .select({ body: ontVersions.body, version: ontVersions.version })
    .from(ontModels)
    .innerJoin(
      ontVersions,
      and(
        eq(ontVersions.modelId, ontModels.id),
        eq(ontVersions.version, ontModels.active),
        eq(ontVersions.space, space),
      ),
    )
    .innerJoin(
      nodes,
      and(
        eq(nodes.id, ontModels.id),
        eq(nodes.spaceId, space),
        isNull(nodes.deletedAt),
        isNull(nodes.archivedAt),
      ),
    )
    .where(and(eq(ontModels.id, modelId), eq(ontModels.space, space)));
  if (!live || (version !== undefined && live.version !== version))
    fail("需要当前发布版本，请重新抽取");
  const result = summary?.(live.body)
    ? await inspectSummary(db, modelId, live.body)
    : await inspect(db, live.body);
  const { rows, issues } = result;
  if (issues.length) fail("需先修复已发布的数据映射");
  assertColumns(live.body);
  return {
    ...live,
    rows: restrictRows(live.body, rows),
    validation:
      "validation" in result
        ? (result.validation as import("./validation-index").Validation["validation"])
        : undefined,
  };
}
export async function sourceFor(db: DbInstance, modelId: string, source: string, lock = false) {
  const query = db
    .select()
    .from(ontSources)
    .where(
      and(
        eq(ontSources.space, getContextSpaceId()),
        eq(ontSources.modelId, modelId),
        eq(ontSources.id, source),
        isNull(ontSources.disabled),
      ),
    );
  const [s] = lock ? await query.for("share") : await query;
  if (!s || !sourceAllowed(source)) return unavailable("SOURCE_DISABLED");
  if (!lock) await assertCurrent();
  configured(s);
  return s;
}
const fingerprint = (r: Candidate) => hash([r.id, r.version, r.sourceId, r.claim, r.evidence]);
async function locateCandidate(db: DbInstance, modelId: string, candidateId: string, lock = false) {
  const query = db
    .select()
    .from(candidates)
    .where(
      and(
        eq(candidates.space, getContextSpaceId()),
        eq(candidates.modelId, modelId),
        eq(candidates.id, candidateId),
      ),
    );
  const [c] = lock ? await query.for("update") : await query;
  if (!c) fail("候选不存在");
  return c;
}
function match(c: Claim, text: string, m: Model, rows: Row[]) {
  const rel = m.relations.find((r) => r.id === c.predicate);
  if (!rel) fail("关系不在已发布模型中");
  const left = identify(m, rows, rel.from, text),
    right = identify(m, rows, rel.to, text);
  return {
    ...c,
    left,
    right,
    subject: left.includes(c.subject) ? c.subject : "",
    object: right.includes(c.object) ? c.object : "",
    polarity: polarity(text),
  };
}
export async function visibleEvidence(
  db: DbInstance,
  modelId: string,
  budget = 100,
  signal?: AbortSignal,
  retrieval?: { scope?: ReadonlySet<string>; candidate?: string; version: number },
) {
  const { body, version, rows } = await activeModel(db, modelId, retrieval?.version);
  const space = getContextSpaceId();
  const allowed = teamScope()?.sources;
  const within = retrieval?.scope
    ? sql`exists (select 1 from jsonb_array_elements_text(${JSON.stringify([...retrieval.scope])}::jsonb) as wanted(value)
    where wanted.value in (${candidates.claim}->>'subject',${candidates.claim}->>'object'))`
    : undefined;
  // Keep opposite statements about the same triple in the review set even
  // when re-reading a single citation. Restrict before the 500-row budget.
  const sameFact = retrieval?.candidate
    ? sql`exists(select 1 from ont_candidates anchor
    where anchor.id=${retrieval.candidate} and anchor.model_id=${modelId} and anchor.space_id=${space} and anchor.version=${version}
    and anchor.status='approved'
    and anchor.source_id in (select s.id from ont_sources s where s.model_id=${modelId} and s.space_id=${space} and s.disabled_at is null
      and ${allowed && !allowed.includes("*") ? sql`s.id in (select jsonb_array_elements_text(${JSON.stringify(allowed)}::jsonb))` : sql`true`})
    and anchor.claim->>'subject'=${candidates.claim}->>'subject'
    and anchor.claim->>'predicate'=${candidates.claim}->>'predicate'
    and anchor.claim->>'object'=${candidates.claim}->>'object')`
    : undefined;
  const found = await db
    .select({ c: candidates, review: requests.status, assertion: ontAssertionSources.assertion })
    .from(candidates)
    .leftJoin(requests, and(eq(requests.spaceId, space), eq(requests.id, candidates.cr)))
    .leftJoin(ontAssertionSources, eq(ontAssertionSources.candidate, candidates.id))
    .where(
      and(
        eq(candidates.modelId, modelId),
        eq(candidates.space, space),
        eq(candidates.version, version),
        within,
        sameFact,
        retrieval ? sql`${candidates.status}<>'rejected'` : undefined,
        allowed && !allowed.includes("*") ? inArray(candidates.sourceId, allowed) : undefined,
      ),
    )
    .orderBy(desc(candidates.createdAt), desc(candidates.id))
    .limit(501);
  // Share only the fresh block within this request. Each excerpt still has its own hash and offsets.
  const cache = new Map<string, ReturnType<typeof readSegment>>();
  const visible = [];
  let hidden = false;
  for (const { c, review, assertion } of found.slice(0, 500)) {
    signal?.throwIfAborted();
    if (!sourceAllowed(c.sourceId)) continue;
    const key = hash([c.sourceId, c.evidence.document, c.evidence.chunk]);
    if (!cache.has(key)) {
      if (cache.size >= budget) {
        hidden = true;
        continue;
      }
      cache.set(
        key,
        sourceFor(db, modelId, c.sourceId).then((s) => readSegment(s, c.evidence)),
      );
    }
    try {
      const text = evidenceText(await cache.get(key)!, c.evidence);
      const claim = match(c.claim, text, body, rows);
      if (
        c.status === "approved" &&
        (!assertion ||
          !claim.subject ||
          !claim.object ||
          hash(claim) !== hash(c.claim) ||
          review !== "merged")
      ) {
        hidden = true;
        continue;
      }
      visible.push({
        id: c.id,
        status: c.status,
        claim,
        source: c.sourceId,
        cr: c.cr,
        review,
        assertion,
        evidence: c.evidence,
        text,
        createdAt: c.createdAt,
      });
    } catch {
      hidden = true;
    }
  }
  const log = await db
    .select({ id: ontDecisions.candidate, reason: ontDecisions.reason })
    .from(ontDecisions)
    .where(
      and(
        eq(ontDecisions.space, space),
        eq(ontDecisions.modelId, modelId),
        eq(ontDecisions.verdict, "reject"),
      ),
    );
  const conflicts = new Map<string, Set<string>>();
  for (const x of visible) {
    if (
      x.status === "rejected" ||
      !x.claim.subject ||
      !x.claim.object ||
      x.claim.polarity === "uncertain"
    )
      continue;
    const k = triple(x.claim),
      polarities = conflicts.get(k) ?? new Set();
    polarities.add(x.claim.polarity);
    conflicts.set(k, polarities);
  }
  const items = visible.map((x) => ({
    ...x,
    reason: log.find((l) => l.id === x.id)?.reason,
    conflict: (conflicts.get(triple(x.claim))?.size ?? 0) > 1,
  }));
  const facts = new Map<string, { claim: Claim; evidence: string[]; conflict: boolean }>();
  for (const x of items) {
    if (x.status !== "approved" || !x.assertion) continue;
    const fact = facts.get(x.assertion) ?? { claim: x.claim, evidence: [], conflict: x.conflict };
    fact.evidence.push(x.id);
    facts.set(x.assertion, fact);
  }
  return { items, facts: [...facts.values()], incomplete: hidden || found.length > 500 };
}
export type Choice = {
  candidate: string;
  subject?: string;
  object?: string;
  predicate?: string;
  reason: string;
};
export async function decide(
  db: DbInstance,
  modelId: string,
  choice: Choice,
  verdict: "accept" | "reject" | "withdraw",
) {
  const actor = resolveActorId(CURRENT_USER_ID),
    space = getContextSpaceId();
  const raw = await locateCandidate(db, modelId, choice.candidate);
  const { body, rows } = await activeModel(db, modelId, raw.version);
  const source = await sourceFor(db, modelId, raw.sourceId);
  const text = await verifyEvidence(source, raw.evidence);
  let claim = raw.claim;
  if (verdict === "accept") {
    claim = match(
      {
        ...claim,
        predicate: choice.predicate || claim.predicate,
        subject: choice.subject || claim.subject,
        object: choice.object || claim.object,
      },
      text,
      body,
      rows,
    );
    try {
      assertClaim(body, rows, claim);
    } catch {
      fail("请选择原文支持的唯一业务对象和正确的关系方向");
    }
    if (claim.polarity === "uncertain") fail("不确定的原文不能确认为事实");
    if ((claim.issue || claim.predicate !== raw.claim.predicate) && !choice.reason.trim())
      fail("请填写消歧或修订依据");
    claim = { ...claim, issue: "" };
  } else if (!choice.reason.trim()) fail("请填写裁决理由");
  return db.transaction(async (tx) => {
    const d = tx as unknown as DbInstance;
    const c = await locateCandidate(d, modelId, choice.candidate, true);
    if (verdict === "withdraw") {
      if (c.status !== "review" || !c.cr) fail("当前候选未在审阅中");
      const [closed] = await tx
        .update(requests)
        .set({ status: "abandoned", updatedAt: new Date() })
        .where(
          and(
            eq(requests.id, c.cr),
            eq(requests.spaceId, space),
            inArray(requests.status, ["in_review", "approved", "changes_requested", "conflict"]),
          ),
        )
        .returning();
      if (!closed) fail("审批状态已变化");
    } else if (c.status !== "pending") fail("候选已经处理");
    await sourceFor(d, modelId, c.sourceId, true);
    const cr = verdict === "accept" ? id("crq") : null;
    if (cr) {
      const op = id("opr"),
        head = id("cmt"),
        target = { spaceId: space, nodeId: modelId, targetType: "node" as const };
      await tx.insert(requests).values({
        ...target,
        id: cr,
        submittedBy: actor,
        reviewPolicySnapshot: { kind: "single", requiredApprovals: 1, ontology: true },
      });
      await insertCommit(d, {
        ...target,
        id: head,
        operationId: op,
        operation: "ontology_assertion_decide",
        author: actor,
        message: "复核业务事实",
        payload: {
          candidateId: c.id,
          version: c.version,
          sourceId: c.sourceId,
          claimHash: fingerprint({ ...c, claim }),
        },
      });
      await tx.insert(ops).values({
        ...target,
        id: op,
        operation: "ontology_assertion_decide",
        changeRequestId: cr,
        headCommitId: head,
      });
    }
    await tx
      .update(candidates)
      .set({ status: cr ? "review" : verdict === "withdraw" ? "pending" : "rejected", claim, cr })
      .where(eq(candidates.id, c.id));
    await tx.insert(ontDecisions).values({
      id: crypto.randomUUID(),
      space,
      modelId,
      candidate: c.id,
      actor,
      verdict,
      reason: choice.reason,
      cr: cr ?? c.cr,
    });
    return { cr };
  });
}
async function checkCandidate(db: DbInstance, op: Operation, commit: Commit, lock = false) {
  const c = await locateCandidate(db, op.nodeId ?? "", String(commit.payload.candidateId), lock);
  if (
    c.cr !== op.changeRequestId ||
    c.sourceId !== commit.payload.sourceId ||
    c.status !== "review" ||
    fingerprint(c) !== commit.payload.claimHash ||
    c.version !== commit.payload.version
  )
    fail("事实或证据已变更");
  const s = await sourceFor(db, c.modelId, c.sourceId, lock);
  return { c, s };
}
export async function verifyAssertion(db: DbInstance, op: Operation, commit: Commit) {
  const { c, s } = await checkCandidate(db, op, commit);
  await assertNodePermission(c.modelId, "write");
  const text = await verifyEvidence(s, c.evidence);
  const { body, rows } = await activeModel(db, c.modelId, c.version);
  const current = match(c.claim, text, body, rows);
  if (hash(current) !== hash(c.claim)) fail("证据匹配已变化，请重新裁决");
}
export async function mergeAssertion(db: DbInstance, op: Operation, commit: Commit) {
  const { c } = await checkCandidate(db, op, commit, true);
  const { space, modelId, version } = c;
  await db
    .select()
    .from(ontModels)
    .where(and(eq(ontModels.space, space), eq(ontModels.id, modelId)))
    .for("update");
  const { body, rows } = await activeModel(db, modelId, version);
  const [vote] = await db
    .select()
    .from(reviews)
    .where(
      and(
        eq(reviews.spaceId, space),
        eq(reviews.changeRequestId, op.changeRequestId),
        eq(reviews.verdict, "approved"),
      ),
    );
  if (
    !vote ||
    vote.reviewerId === "system:auto-merge" ||
    (process.env.ONTOLOGY_TEAM === "1" && vote.reviewerId === commit.author) ||
    vote.visibleOperationHeads[op.id] !== commit.id
  )
    fail("需要明确审阅事实");
  const rel = assertClaim(body, rows, c.claim);
  const { predicate, subject, object, polarity: sign } = c.claim;
  if (sign === "uncertain") fail("不能确认不确定事实");
  const key = hash([space, modelId, version, predicate, subject, object, sign]);
  if (sign === "positive" && (!rel.many || rel.oneToOne)) {
    const prior = await db
      .select()
      .from(ontAssertions)
      .where(
        and(
          eq(ontAssertions.space, space),
          eq(ontAssertions.modelId, modelId),
          eq(ontAssertions.version, version),
          eq(ontAssertions.predicate, predicate),
          eq(ontAssertions.polarity, "positive"),
        ),
      );
    if (
      prior.some(
        (a) =>
          (!rel.many && a.subject === subject && a.object !== object) ||
          (rel.oneToOne && a.object === object && a.subject !== subject),
      )
    )
      fail("存在不符合基数的已审断言，请核对");
  }
  await db
    .insert(ontAssertions)
    .values({ id: key, space, modelId, version, predicate, subject, object, polarity: sign })
    .onConflictDoNothing();
  await db
    .insert(ontAssertionSources)
    .values({ assertion: key, candidate: c.id, cr: op.changeRequestId });
  await db.update(candidates).set({ status: "approved" }).where(eq(candidates.id, c.id));
  await db.insert(ontDecisions).values({
    id: crypto.randomUUID(),
    space,
    modelId,
    candidate: c.id,
    verdict: "approved",
    actor: vote.reviewerId,
    reason: "明确复核",
    cr: op.changeRequestId,
  });
}
