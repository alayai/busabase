import "server-only";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import {
  getContextIsSpaceManager,
  getContextPermissionLevel,
  getContextSpaceId,
  resolveActorId,
} from "../../context";
import { getDb } from "../../db";
import { CURRENT_USER_ID } from "../../logic/kernel";
import { assertNodePermission, assertNodeVisible } from "../../logic/node-acl";
import { ensureReady } from "../../logic/seed";
import { activeModel, visibleEvidence } from "./assertions";
import { hash } from "./connectors";
import {chat,localModel} from "./ai";
import {interpret} from "./query-language";
import {followUp} from "./follow-up";
import { bindings, digest, fail, inspect } from "./merge";
import {executeMetric,supportsMetric} from "./metrics-sql";
import {compileReadPlan,readReceipt} from "./read-plan";
import { canonical, modelSchema, type Row } from "./model";
import {
  type Answer,
  type Citation,
  executeIntent,
  directMetric,
  formula,
  glossary,
  intentSchema,
  parseIntent,
  reference,
} from "./query";
import { ontModels, ontQueryRuns as runs, ontMetricTests as tests } from "./schema";
import { assertCurrent, lockCurrentGrant, policyRevision, teamScope } from "./team";

export const queryActions = z.enum([
  "query-plan",
  "query-execute",
  "query-cancel",
  "query-catalog",
  "metric-preview",
  "metric-certify",
  "query-ask",
]);
const input = z
  .object({
    action: queryActions,
    id: z.string().min(1).max(150),
    question: z.string().trim().max(500).default(""),
    intent: intentSchema.optional(),
    assist:z.literal(true).optional(),
    previous:z.strictObject({trace:z.string().uuid(),signature:z.string().length(64)}).optional(),
    trace: z.string().uuid().optional(),
    signature: z.string().length(64).optional(),
    expected: z.number().finite().optional(),
    draft: modelSchema.optional(),
    revision: z.number().int().optional(),
  })
  .strict();
const secret = randomBytes(32);
const watermark = (rows: Row[]) => hash(rows.map((x) => [x.id, x.head]).sort());
const sign = (r: typeof runs.$inferSelect) =>
  createHmac("sha256", secret)
    .update(
      canonical([
        r.id,
        r.modelId,
        r.space,
        r.version,
        r.policy,
        r.actor,
        r.planHash,
        r.stats.compiledHash,
        r.stats.sqlMetric,
        r.stats.parser,
        r.stats.modelCalls,
        r.stats.parent,
        r.watermark,
        r.expires.getTime(),
      ]),
    )
    .digest("hex");
const resultDigest = (v: unknown) => hash(["result", v]);
export async function queryRequest(
  raw: unknown,
  surface: "web" | "mcp" = "web",
  signal?: AbortSignal,
): Promise<unknown> {
  const q = input.parse(raw);
  if(q.previous&&(q.action!=="query-plan"||surface!=="web"||q.intent||q.assist||!q.question))
    fail("追问需要使用已执行的工作台查询，请重新提问");
  if(q.assist&&(q.action!=="query-plan"||surface!=="web"||!localModel()))
    fail("本机模型解析仅适用于已启用模型的工作台查询计划");
  if(q.action==="query-execute"&&(q.question||q.intent||q.draft||q.expected!==undefined||q.revision!==undefined))
    fail("执行时只接受原计划，请先重新规划");
  if (surface === "mcp" && !["query-ask", "query-catalog", "query-plan"].includes(q.action))
    fail("只读工具不支持此操作");
  await ensureReady();
  const db = await getDb(),
    space = getContextSpaceId(),
    actor = resolveActorId(CURRENT_USER_ID),
    modelId = q.id;
  const scope = and(eq(runs.space, space), eq(runs.modelId, modelId), eq(runs.actor, actor));
  const identity = { actor, modelId, space };
  const policy = hash([
    identity,
    surface,
    getContextPermissionLevel(),
    getContextIsSpaceManager(),
    policyRevision(),
  ]);
  const trace = q.trace ?? randomUUID();
  const owned = and(scope, eq(runs.id, trace), eq(runs.policy, policy));
  const [previous]=q.previous?await db.select().from(runs).where(and(scope,eq(runs.policy,policy),eq(runs.id,q.previous.trace),
    inArray(runs.state,["answered","partial"]),gt(runs.expires,new Date()))):[];
  if(q.previous&&(!previous||sign(previous)!==q.previous.signature||hash(previous.plan)!==previous.planHash))
    fail("上次查询已失效，请重新生成计划");
  if (q.action === "query-cancel") {
    const [cancelled] = await db
      .update(runs)
      .set({ state: "cancelled" })
      .where(and(owned, inArray(runs.state, ["planned", "executing"])))
      .returning();
    if (!cancelled) fail("计划不可取消");
    return { trace, status: "cancelled" };
  }
  const executing = q.action === "query-execute" || q.action === "metric-certify";
  const [existing] = executing ? await db.select().from(runs).where(owned) : [];
  if (
    executing &&
    (!existing || q.signature !== sign(existing) || existing.planHash !== hash(existing.plan))
  )
    fail("计划不可用，请重新规划");
  const start = Date.now();
  let resolvedSql=previous?.stats.sqlMetric===true;
  const check = async () => {
    signal?.throwIfAborted();
    await assertNodeVisible(modelId);
    return activeModel(db,modelId,undefined,m=>{
      if(executing)return existing?.stats.sqlMetric===true;
      if(q.action==="query-catalog")return true;
      if(q.assist||previous)return resolvedSql;
      const intent=q.intent??intentSchema.parse({});
      const parsed=q.question?directMetric(m,q.question,intent):parseIntent(m,[],"",intent);
      return !!parsed && !("status" in parsed) && supportsMetric(m,parsed);
    });
  };
  try {
    if (q.action === "metric-preview") {
      await assertNodePermission(modelId, "write");
      const [model] = await db
        .select()
        .from(ontModels)
        .where(and(eq(ontModels.id, modelId), eq(ontModels.space, space)));
      if (!model || model.revision !== q.revision || !q.draft || !q.intent?.metric)
        fail("请刷新草稿并选择指标");
      const inspected = await inspect(db, q.draft);
      if (inspected.issues.length) fail(inspected.issues[0].message);
      return executeIntent(q.draft, inspected.rows, q.intent).answer;
    }
    let live = await check();
    const { body, rows, version } = live;
    let stamp = live.validation?.stamp??watermark(rows);
    const modelDigest = digest(body);
    if (q.action === "query-catalog") {
      const history = await db
        .select()
        .from(tests)
        .where(
          and(
            eq(tests.space, space),
            eq(tests.modelId, modelId),
            eq(tests.version, version),
            eq(tests.digest, modelDigest),
          ),
        )
        .orderBy(desc(tests.createdAt));
      return {
        version,
        terms: glossary(body),
        metrics:
          body.measures?.map((d) => {
            const last = history.find((x) => x.metric === d.id);
            return {
              id: d.id,
              label: d.label,
              formula: formula(body, d),
              certified: last?.passed === 1,
              test: last?.trace,
              checkedAt: last?.createdAt,
            };
          }) ?? [],
        paths: body.paths ?? [],
        parserModel:surface==="web"?localModel():null,
        modelCalls: 0,
      };
    }
    let job = existing;
    if (!executing) {
      const base=q.intent??intentSchema.parse({});
      if(previous&&(previous.version!==version||previous.watermark!==stamp))
        fail("上次查询的版本或数据已变化，请重新提问");
      const follow=previous?followUp(body,intentSchema.parse(previous.plan),q.question):undefined;
      const model=q.assist?localModel():null;
      const suggestion=model?await interpret(body,rows,q.question,base,async(instructions,content,format)=>{
        await assertCurrent();
        const limit=AbortSignal.timeout(30000);
        return chat(model,instructions,content,format,signal?AbortSignal.any([limit,signal]):limit);
      }):undefined;
      const parsed=follow??suggestion?.parsed??parseIntent(body,rows,q.question,base);
      if(previous&&!("status" in parsed)&&resolvedSql&&!supportsMetric(body,parsed)){
        resolvedSql=false;
        live=await check();
        if(live.version!==version||digest(live.body)!==modelDigest)fail("上次查询已失效，请重新提问");
        const refreshed=await activeModel(db,modelId,version,()=>true);
        if(refreshed.validation?.stamp!==previous.watermark)fail("查询数据已变化，请重新提问");
        stamp=watermark(live.rows);
      }
      const modelCalls=suggestion?.modelCalls??0;
      const parser=previous?"follow-up":modelCalls?model:"rules";
      if(modelCalls){
        const current=await check();
        if(current.version!==version||digest(current.body)!==modelDigest||watermark(current.rows)!==stamp)
          fail("解析期间版本或数据发生变化，请重新提问");
        if(!("status" in parsed)&&supportsMetric(body,parsed)){
          resolvedSql=true;
          live=await check();
          if(live.version!==version||digest(live.body)!==modelDigest||!live.validation)
            fail("指标映射已变化，请重新提问");
          stamp=live.validation.stamp;
        }
      }
      if (!("status" in parsed)) {
        if ((parsed.term&&(parsed.metric||parsed.root||parsed.target||parsed.path||parsed.evidence||parsed.filters.length||parsed.month||parsed.group||parsed.offset))||
          (parsed.candidate&&!parsed.evidence)||(parsed.target&&(parsed.metric||!parsed.root)))
          fail("查询参数组合不一致，请重新规划");
        const knownTerms = glossary(body);
        if (
          (parsed.metric && !body.measures?.some((d) => d.id === parsed.metric)) ||
          (parsed.path && !body.paths?.some((d) => d.id === parsed.path)) ||
          (parsed.root && !rows.some((r) => r.id === parsed.root)) ||
          (parsed.term && !knownTerms.some((x) => x.id === parsed.term)) ||
          (parsed.target && !body.concepts.some((c) => c.id === parsed.target)) ||
          [...parsed.filters.map((f) => f.field), ...(parsed.group ? [parsed.group] : [])].some(
            (field) => !body.concepts.some((c) => c.props.some((p) => p.id === field)),
          )
        )
          fail("查询引用已失效，请刷新并重新选择");
      }
      const blocked = "status" in parsed;
      const compiled=blocked?undefined:compileReadPlan(body,rows,parsed,live.validation?"postgres":"model");
      const plan = blocked
        ? { blocked: parsed.status }
        : Object.fromEntries(Object.entries(parsed).filter(([, v]) => v !== undefined));
      const savePlan = (conn: typeof db) => conn
        .insert(runs)
        .values({
          ...identity,
          id: randomUUID(),
          version,
          policy,
          plan,
          stats:{sqlMetric:!!live.validation,compiledHash:compiled?hash([modelDigest,compiled]):null,parser,modelCalls,parent:previous?.id??null},
          planHash: hash(plan),
          watermark: stamp,
          state: blocked ? parsed.status : "planned",
          expires: new Date(Date.now() + 120000),
        })
        .returning();
      // A concurrent grant change invalidates existing plans. Serialize new
      // inserts with that change, without holding the lock during execution.
      const [created] = teamScope() ? await db.transaction(async tx => {
        const conn = tx as unknown as typeof db;
        await lockCurrentGrant(conn);
        return savePlan(conn);
      }) : await savePlan(db);
      if (blocked) return { ...parsed, trace: created.id, version,parser,modelCalls };
      job = created;
      if (q.action === "query-plan")
        return {
          trace: job.id,
          version,
          signature: sign(job),
          expires: job.expires,
          plan,
          status: "planned",
          parser,modelCalls,matched:suggestion?.matched,parent:previous?.id,
          engine:live.validation?"postgres":"model",
          compiled,compiledHash:job.stats.compiledHash,
          planHash:job.planHash,
          watermark: stamp,
        };
    }
    if (job.version !== version || job.watermark !== stamp || job.expires.getTime() <= Date.now())
      fail("计划已过期或版本、数据已变化，请重新规划");
    const intent = intentSchema.parse(job.plan);
    const compiled=compileReadPlan(body,rows,intent,live.validation?"postgres":"model");
    if(job.stats.compiledHash!==hash([modelDigest,compiled]))fail("已发布口径或执行计划发生变化，请重新规划");
    const metric = body.measures?.find((x) => x.id === intent.metric);
    if (q.action === "metric-certify") {
      await assertNodePermission(modelId, "write");
      if (!metric || job.state !== "answered" || q.expected === undefined || !job.stats.valueDigest)
        fail("请先完成数值试算");
      const passed = job.stats.valueDigest === resultDigest(q.expected);
      const test = randomUUID();
      await db.insert(tests).values({
        ...identity,
        id: test,
        version,
        metric: metric.id,
        trace: job.id,
        digest: modelDigest,
        passed: passed ? 1 : 0,
      });
      return { trace: job.id, test, passed };
    }
    const where = and(scope, eq(runs.id, job.id), eq(runs.policy, policy));
    const [claimed] = await db
      .update(runs)
      .set({ state: "executing" })
      .where(and(where, eq(runs.state, "planned"), gt(runs.expires, new Date())))
      .returning();
    if (!claimed) fail("计划已取消、已执行或已过期");
    try {
      const plan=live.validation?(await bindings(db,body)).plans.find(p=>p.c.id===metric?.concept):undefined;
      if(live.validation&&!plan)fail("指标映射发生变化，请刷新");
      const result = plan?await executeMetric(db,body,plan,intent):executeIntent(body, rows, intent);
      const answer: Answer = result.answer;
      if (intent.term) {
        const [latest] = await db
          .select()
          .from(tests)
          .where(
            and(
              eq(tests.space, space),
              eq(tests.modelId, modelId),
              eq(tests.version, version),
              eq(tests.digest, modelDigest),
              eq(tests.metric, intent.term),
            ),
          )
          .orderBy(desc(tests.createdAt))
          .limit(1);
        if (answer.formula)
          answer.message += " · " + (latest?.passed === 1 ? "样例已认证" : "待认证");
      }
      if (intent.evidence && answer.status === "answered" && !teamScope()?.denied.length) {
        const all = !intent.metric && !intent.root && !intent.term;
        const evidence = await visibleEvidence(db, modelId, 20, signal,{version,scope:all?undefined:result.scope,candidate:intent.candidate});
        const refs = new Map(rows.map((r) => [r.id, reference(body, r).label]));
        const citations: Citation[] = [];
        for (const x of evidence.items) {
          const c = x.claim;
          if (
            x.status !== "approved" ||
            c.polarity !== "positive" ||
            (!all && !result.scope.has(c.subject) && !result.scope.has(c.object)) ||
            (intent.candidate && intent.candidate !== x.id)
          )
            continue;
          if (!refs.has(c.subject) || !refs.has(c.object)) continue;
          const relation = body.relations.find((r) => r.id === c.predicate);
          if (!relation) continue;
          const e = x.evidence;
          citations.push({
            source:x.source,revision:e.revision,assertion:x.assertion??undefined,
            candidate: x.id,
            claim: refs.get(c.subject) + " → " + relation.label + " → " + refs.get(c.object),
            document: e.document,
            chunk: e.chunk,
            start: e.start,
            end: e.end,
            hash: e.hash,
            text: x.text,
            conflict: x.conflict,
            cr: x.cr,
          });
          if (citations.length >= 20) {
            answer.truncated = true;
            break;
          }
        }
        answer.citations = citations;
        if (!citations.length || evidence.incomplete || citations.some((x) => x.conflict)) {
          answer.status = metric || citations.length ? "partial" : "unanswerable";
          answer.message =
            (metric ? answer.message + " · " : "") +
            (citations.some((x) => x.conflict)
              ? "存在相反证据，需复核"
              : citations.length
                ? "部分证据未核验"
                : "缺少可核验的已批准证据");
        }
      }
      if (intent.evidence && teamScope()?.denied.length) {
        answer.status = metric ? "partial" : "unanswerable";
        answer.message = "当前范围不开放原文";
      }
      await assertCurrent();
      const latest = await check();
      if (latest.version !== version || (latest.validation?.stamp??watermark(latest.rows)) !== stamp)
        fail("查询期间版本或数据已变化，请重新规划");
      const receipt=readReceipt(compiled,answer);
      const stats = {
        compiledHash:job.stats.compiledHash,receipt,
        sqlMetric:!!plan,
        ms: Date.now() - start,
        modelCalls:job.stats.modelCalls,parser:job.stats.parser,parent:job.stats.parent,
        modelCost: 0,
        records: answer.count ?? 0,
        evidenceIds: answer.citations?.map((c) => c.candidate) ?? [],
        valueDigest: typeof answer.value === "number" ? resultDigest(answer.value) : null,
      };
      const [finished] = await db
        .update(runs)
        .set({ state: answer.status, stats })
        .where(and(where, eq(runs.state, "executing"), gt(runs.expires, new Date())))
        .returning();
      if (!finished) fail("计划已取消或过期");
      return {
        ...answer,
        trace: job.id,
        version,
        signature: sign(job),
        watermark: stamp,
        planHash: job.planHash,
        elapsed: stats.ms,
        engine:plan?"postgres":"model",
        compiledHash:job.stats.compiledHash,receipt,
        readAt: new Date().toISOString(),
        plan: intent,
        modelCalls:stats.modelCalls,parser:stats.parser,
      };
    } catch (e) {
      await db
        .update(runs)
        .set({ state: signal?.aborted ? "cancelled" : "failed" })
        .where(and(where, eq(runs.state, "executing")));
      throw e;
    }
  } catch (e) {
    if (executing)
      await db
        .update(runs)
        .set({ state: "invalidated" })
        .where(and(owned, eq(runs.state, "planned")));
    throw e;
  }
}
export async function auditDenial() {
  const db = await getDb();
  const trace = randomUUID();
  await db.insert(runs).values({
    id: trace,
    space: getContextSpaceId(),
    actor: "mcp",
    modelId: "",
    version: 0,
    plan: {},
    planHash: hash({}),
    watermark: "",
    policy: "read-only",
    expires: new Date(),
    state: "denied",
  });
  return trace;
}
