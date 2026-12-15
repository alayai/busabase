// Production Next build on loopback, isolated PostgreSQL and RustFS. No simulated HTTP providers.
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, openSync, closeSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import postgres from "postgres";

const host = "127.0.0.1",
  port = 15440,
  url = `http://${host}:${port}`;
const pg = new URL(process.env.PG_DATABASE_URL),
  s3 = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(s3.host, "127.0.0.1:19000");
assert.ok(["/ontology", "/ontology_test_mvp"].includes(pg.pathname));
assert.equal(s3.protocol, "s3:");
const model = process.env.ONTOLOGY_AI_MODEL || "qwen2.5:3b";
const wk = process.env.ONTOLOGY_M9_WK_TOKEN,
  kb = process.env.ONTOLOGY_M9_WK_KB,
  docId = process.env.ONTOLOGY_M9_WK_DOC;
assert.ok(!wk || (kb && docId));
const build = readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
const out = `.tmp/evidence/m910/${build}/`;
mkdirSync(out, { recursive: true });
const report = {
  build,
  started: new Date(),
  model,
  services: { postgres: true, rustfs: true, ollama: true, weknora: wk ? "trial" : "skipped" },
  checks: [],
};
function pass(name, details = {}) {
  console.log("PASS", name, details);
  report.checks.push({ name, ...details });
  writeFileSync(`${out}report.json`, `${JSON.stringify(report, null, 2)}\n`);
}
const token = randomUUID().slice(0, 8);
const target = "ontology_m910_qa";
const admin = postgres(pg.href, { max: 1, onnotice() {} });
try {
  if (!(await admin`select 1 from pg_database where datname=${target}`).length)
    await admin`create database ${admin(target)}`;
} finally {
  await admin.end();
}
pg.pathname = `/${target}`;
s3.pathname = "/ontology-m910-qa";
const env = {
  ...process.env,
  PG_DATABASE_URL: pg.href,
  STORAGE_URL: s3.href,
  ONTOLOGY_TEAM: "0",
  ONTOLOGY_LOCAL: "1",
  ONTOLOGY_READ_ONLY: "0",
  ONTOLOGY_AI_MODEL: model,
  ONTOLOGY_SOURCE_M9WK: wk ?? "",
  NEXT_TELEMETRY_DISABLED: "1",
  ONTOLOGY_CONNECTIONS: JSON.stringify(
    wk
      ? [
          {
            kind: "weknora",
            id: "trial",
            auth: "bearer",
            scopes: [kb],
            endpoint: "http://127.0.0.1:18082",
            credentialRef: "ONTOLOGY_SOURCE_M9WK",
          },
        ]
      : [],
  ),
};
delete env.ONTOLOGY_M9_WK_TOKEN;
const boot = spawnSync(process.execPath, ["scripts/ontology-bootstrap.mjs"], {
  env,
  windowsHide: true,
  encoding: "utf8",
});
assert.equal(boot.status, 0, "QA migration or bucket initialization failed");
assert.ok(!(await fetch(url).catch(() => null)), "QA port busy");
const fd = openSync(".tmp/m910-server.log", "a");
const app = spawn(
  process.execPath,
  ["../../node_modules/next/dist/bin/next", "start", "--hostname", host, "-p", String(port)],
  { cwd: "apps/busabase", env, windowsHide: true, stdio: ["ignore", fd, fd] },
);
closeSync(fd);
let browser, page;
const post = async (action, body = {}, denied = false) => {
  const r = await fetch(`${url}/api/ontology`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-ontology": "workbench" },
    body: JSON.stringify({ ...body, action }),
    signal: AbortSignal.timeout(170000),
  });
  const data = await r.json();
  if (wk) assert.ok(!JSON.stringify(data).includes(wk));
  if (denied) {
    assert.ok([409, 422].includes(r.status), `${action} should be refused: ${r.status}`);
    return data.error;
  }
  assert.ok(r.ok, `${action} ${r.status} ${data.error}`);
  return data;
};
const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
const shot = async (name) => page.screenshot({ path: `${out + name}.png`, fullPage: true });
const check = async (action, click) => {
  const waiting = page.waitForResponse(
    (r) =>
      r.url() === `${url}/api/ontology` &&
      r.request().method() === "POST" &&
      r.request().postDataJSON().action === action,
    { timeout: 170000 },
  );
  await click();
  const r = await waiting;
  const d = await r.json();
  assert.ok(r.ok(), `${action} ${r.status()} ${d.error}`);
  return d;
};
const git = (...args) =>
  execFileSync("git", ["-C", "../busabase", ...args], { encoding: "utf8" }).trim();
const sourceTip = "d5414594";
const merges = git("log", sourceTip, "--grep=^Merge pull request", "-5", "--format=%H %s")
  .split(/\r?\n/)
  .map((line) => {
    const [, sha, num] = line.match(/^([a-f0-9]{40}) Merge pull request #(\d+) /);
    return { sha, num: `PR${num}`, line };
  });
assert.equal(merges.length, 5);
const first = merges[0];
const prop = (id, label) => ({ id, label, kind: "text", required: true, key: true });
async function seed(name, draft, records) {
  const { id } = await post("create", { name: `${name} ${token}`, draft });
  const { revision } = await post("provision", { id, revision: 1 });
  const { cr } = await post("submit", { id, revision });
  await post("publish", { id, revision, cr });
  for (const [concept, values] of records) await post("write", { id, concept, values, version: 1 });
  const state = await post("get", { id });
  return { id, state, bases: state.model.draft.concepts.map((c) => c.base) };
}
async function extract(id, source, predicate, documents = [], term) {
  const input = {
    id,
    source,
    key: randomUUID(),
    version: 1,
    template: { predicates: [predicate], documents, terms: { [predicate]: [term] } },
  };
  const job = await post("extract-run", input);
  assert.equal((await post("extract-run", input)).id, job.id);
  const finished = await post("job-step", { id, job: job.id });
  assert.equal(finished.state, "done");
  return (await post("candidates", { id })).items;
}
try {
  for (let i = 0; i < 100; i++) {
    await delay(250);
    assert.equal(app.exitCode, null);
    if ((await fetch(`${url}/ontology`).catch(() => null))?.ok) break;
  }
  const source = await seed(
    "Git 来源",
    {
      concepts: [
        { id: "pull", label: "合并请求", props: [prop("prcode", "请求编号")] },
        { id: "revision", label: "代码提交", props: [prop("commitcode", "提交编号")] },
      ],
      relations: [
        {
          id: "links",
          label: "对应",
          from: "pull",
          to: "revision",
          inverse: "来自",
          min: 0,
          many: false,
        },
      ],
    },
    merges.map((m) => ["revision", { commitcode: m.sha.slice(0, 8) }]),
  );
  for (const m of merges) {
    const commit = source.state.live.rows.find((r) => r.values.commitcode === m.sha.slice(0, 8));
    await post("write", {
      id: source.id,
      version: 1,
      concept: "pull",
      values: { prcode: m.num, links: commit.id },
    });
  }
  const { bases } = source;
  const { id } = await post("create", { name: `代码交付追溯 ${token}` });
  const input = { id, revision: 1, bases };
  const before = await post("base-page", { id, bases: [bases[0]] });
  assert.equal(before.rows.length, 5);
  assert.ok(before.rows.flatMap((r) => r.values).includes(first.num));
  await post("base-page", { id, bases: ["not-in-scope"] }, true);
  const text = `${first.num} 对应 ${first.sha.slice(0, 8)}。\n${first.line}`;
  const { doc } = await post("doc-create", { id, name: "Git 合并凭据", data: text });
  const src = (await post("source-add", { id, name: "Git 合并凭据", config: { kind: "doc", doc } }))
    .source;
  const ctx = await post("ai-context", { id, evidence: { source: src } });
  assert.equal(ctx.text, text);
  assert.equal(ctx.evidence.digest, createHash("sha256").update(text).digest("hex"));
  const goal =
    "保留目录中的合并请求与代码提交两类对象。合并请求按请求编号唯一标识，代码提交按提交编号唯一标识。描述各对象的业务含义。已有对应关系，无需新增关系。为合并请求定义请求总数，按请求编号使用 count 计数。";
  await post("ai-preview", { ...input, goal }, true);
  await post(
    "ai-preview",
    { ...input, goal, consent: true, evidence: { source: src, fingerprint: "0".repeat(64) } },
    true,
  );
  pass("真实 Git 合并记录入库，RustFS 回读，拒绝越权表、缺少确认及错误原文摘要", {
    origin: `busabase@${git("rev-parse", sourceTip)}`,
    records: 10,
    first: first.line,
  });
  browser = await chromium.launch({ channel: "msedge", headless: true });
  page = await browser.newPage({ viewport: { width: 1520, height: 980 } });
  page.setDefaultTimeout(20000);
  page.on("dialog", (d) => d.accept());
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${url}/ontology?node=${id}`);
  await button("建模建议").click();
  await page.getByLabel("AI 自动建模").check();
  await page.getByLabel("扫描或导入").selectOption("base");
  for (const b of source.state.sources.filter((s) => bases.includes(s.id)))
    await page.locator(".oi-bases label").filter({ hasText: b.slug }).locator("input").check();
  await button("核对数据 · 合并请求").click();
  await page.getByText(first.num, { exact: true }).first().waitFor();
  await page.getByLabel("业务建模需求").fill(goal);
  await page.getByLabel("建模文档").selectOption(src);
  await button("核对原文").click();
  await page.getByText(first.line, { exact: false }).first().waitFor();
  await page.getByLabel(/确认将需求/).check();
  await shot("01-input");
  const start = Date.now();
  const preview = await check("ai-preview", () => button("生成 AI 建模建议").click());
  assert.equal(preview.report.ai.model, model);
  assert.equal(preview.report.ai.evidence.digest, ctx.evidence.digest);
  assert.equal(preview.report.model.concepts.length, 2);
  assert.ok(preview.report.model.concepts.some((c) => c.description));
  assert.ok(!JSON.stringify(preview.report).includes(first.line));
  assert.equal((await post("get", { id })).model.draft.concepts.length, 0);
  pass("Edge 真实 Ollama 目录与文档联合建模，预览未写草稿", {
    elapsedMs: Date.now() - start,
    model,
    changes: preview.changes.length,
    metrics: preview.report.model.measures?.length ?? 0,
    inputHash: preview.report.ai.inputHash,
    outputHash: preview.report.ai.outputHash,
  });
  const apply = { id, run: preview.run, revision: 1, selected: preview.changes.map((d) => d.path) };
  await post("source-toggle", { id, source: src, disabled: true });
  await post("import-apply", apply, true);
  await post("source-toggle", { id, source: src, disabled: false });
  await button("仅选全部新增").click();
  await shot("02-preview");
  await check("import-apply", () => button(/应用至草稿/).click());
  await post("import-apply", apply, true);
  await page.getByText(/已采纳 .* 项至草稿/).waitFor();
  await button("审阅与版本").click();
  await page.getByText("AI 建模依据与采纳记录").click();
  await button("回查建模原文").click();
  await page.getByText(first.line, { exact: false }).first().waitFor();
  const validation = await check("check", () => button("校验").click());
  assert.deepEqual(validation.issues, []);
  assert.equal(validation.rows.length, 10);
  await page.getByPlaceholder("本次发布的原因与影响").fill("核对 Git 原始记录、映射和业务键");
  await check("submit", () => button("提交审阅").click());
  await button("确认并发布").waitFor();
  assert.equal((await post("get", { id })).model.active, 0);
  await post("query-ask", { id, intent: { evidence: true } }, true);
  await shot("03-review");
  await check("publish", () => button("确认并发布").click());
  await page.getByText("v1 已发布", { exact: true }).first().waitFor();
  const published = await post("get", { id });
  assert.equal(published.model.active, 1);
  assert.equal(published.live.rows.length, 10);
  const history = await post("ai-history", { id });
  assert.equal(history[0].ai.applied.paths.length, apply.selected.length);
  const pred = published.history[0].body.relations.find((r) => r.label === "对应").id;
  const metric = published.history[0].body.measures?.find((m) => m.fn === "count");
  assert.ok(metric);
  assert.equal((await post("query-ask", { id, intent: { metric: metric.id } })).value, 5);
  pass("来源停用、重放及未发布查询被拒绝，Edge 核对原文、校验、提交、审阅并发布 v1", {
    accepted: apply.selected.length,
    rows: 10,
    metric: metric?.label ?? null,
  });
  const items = await extract(id, src, pred, [], "对应");
  const found = items.find((x) => x.claim.subject && x.claim.object);
  assert.ok(found);
  await button("文档与证据").click();
  await button("回查原文").click();
  const card = page.locator("article").filter({ hasText: `${first.num} 对应` });
  await check("candidate-decide", () => card.getByRole("button", { name: "提交复核" }).click());
  const query = () => post("query-ask", { id, intent: { evidence: true, candidate: found.id } });
  assert.equal((await query()).status, "unanswerable");
  await check("candidate-approve", () =>
    card.getByRole("button", { name: "批准并合并事实" }).click(),
  );
  const answer = await query();
  assert.equal(answer.status, "answered");
  assert.equal(answer.citations[0].document, doc);
  await button("指标与问答").click();
  await page.getByLabel("业务问题").fill(`${first.num} 的文档证据`);
  await check("query-plan", () => button("生成计划").click());
  const result = await check("query-execute", () => button("执行计划").click());
  assert.equal(result.citations[0].candidate, found.id);
  assert.equal(result.count, 1);
  assert.ok(result.records[0].label.includes(first.sha.slice(0, 8)));
  await button(/· 回查原文/)
    .first()
    .click();
  await page.locator("blockquote").filter({ hasText: first.num }).waitFor();
  await shot("04-answer");
  await post("source-toggle", { id, source: src, disabled: true });
  assert.equal((await query()).status, "unanswerable");
  await post("source-toggle", { id, source: src, disabled: false });
  assert.deepEqual(errors, []);
  pass("Edge 事实双阶段复核，发布后问答、回查及撤权", {
    claim: answer.citations[0].claim,
    directLinks: result.count,
    citations: result.citations.length,
    trace: result.trace,
    edge: browser.version(),
  });
  await browser.close();
  browser = undefined;

  if (wk) await checkWeKnora();
  await checkScale();
  if (process.argv.includes("--probe-auto")) await probeExistingAuto();
  report.finished = new Date();
  pass("completed");
} catch (e) {
  if (browser && page) {
    await shot("diagnostic").catch(() => {});
    console.error(
      (
        await page
          .locator("[role=alert]")
          .allTextContents()
          .catch(() => [])
      )
        .join(" ")
        .slice(0, 500),
    );
  }
  throw e;
} finally {
  await browser?.close();
  app.kill();
}

async function checkWeKnora() {
  const { id } = await post("create", { name: `WeKnora 质检 ${token}` });
  const { source } = await post("source-add", {
    id,
    name: "试用知识库",
    config: { kind: "weknora", profile: "trial", kb },
  });
  const probe = await post("source-probe", { id, source });
  const evidence = { source, document: docId };
  const ctx = await post("ai-context", { id, evidence });
  assert.match(ctx.text, /M01 涉及 Q01/);
  assert.match(ctx.text, /M02 不涉及 Q02/);
  await post(
    "ai-context",
    { id, evidence: { source, document: "different", chunk: ctx.evidence.chunk } },
    true,
  );
  const goal =
    "建立物料和质量问题两个对象。物料的业务键是物料编号，质量问题的业务键是问题编号。仅定义一个关系，从物料到质量问题，关系名为涉及，反向名为影响，允许多个。无需额外属性和指标。";
  const preview = await post("ai-preview", {
    id,
    revision: 1,
    goal,
    consent: true,
    evidence: { ...evidence, chunk: ctx.evidence.chunk, fingerprint: ctx.fingerprint },
  });
  const m = preview.report.model;
  assert.equal(m.concepts.length, 2);
  const material = m.concepts.find((c) => c.label === "物料"),
    issue = m.concepts.find((c) => c.label === "质量问题");
  const rel = m.relations.find((r) => r.from === material.id && r.to === issue.id);
  assert.ok(rel);
  const key = (c) => c.props.find((p) => p.key).id;
  const apply = { id, revision: 1, run: preview.run, selected: preview.changes.map((d) => d.path) };
  await post("import-apply", { ...apply, selected: [`${rel.id}/*`] }, true);
  const saved = await post("import-apply", apply);
  const { revision } = await post("provision", { id, revision: saved.revision });
  const { cr } = await post("submit", { id, revision });
  await post("publish", { id, revision, cr });
  for (const [c, value] of [
    [material, "M01"],
    [issue, "Q01"],
    [material, "M02"],
    [issue, "Q02"],
  ]) {
    await post("write", { id, version: 1, concept: c.id, values: { [key(c)]: value } });
  }
  const candidates = await extract(id, source, rel.id, [docId], "涉及");
  const pos = candidates.find(
    (x) => x.claim.polarity === "positive" && x.claim.subject && x.claim.object,
  );
  const neg = candidates.find((x) => x.claim.polarity === "negative");
  assert.ok(pos && neg);
  assert.equal(pos.evidence.chunk, ctx.evidence.chunk);
  await post("candidate-decide", {
    id,
    candidate: neg.id,
    verdict: "reject",
    reason: "否定描述不能作为肯定事实",
  });
  const decision = await post("candidate-decide", { id, candidate: pos.id, verdict: "accept" });
  const ask = () => post("query-ask", { id, intent: { evidence: true } });
  assert.equal((await ask()).status, "unanswerable");
  await post("candidate-approve", { id, candidate: pos.id, cr: decision.cr });
  const answer = await ask();
  assert.equal(answer.citations.length, 1);
  assert.match(answer.citations[0].text, /M01 涉及 Q01/);
  assert.equal(answer.citations[0].document, docId);
  await post("source-toggle", { id, source, disabled: true });
  assert.equal((await ask()).status, "unanswerable");
  pass("WeKnora 真实分块和本机 AI 从零建模，测试数据正负事实、跨文档拒绝、审批及撤权", {
    probe: probe.capability,
    chunkDigest: ctx.evidence.digest,
    objects: m.concepts.map((c) => c.label),
    relation: rel.label,
    citations: answer.citations.length,
  });
}
async function probeExistingAuto() {
  // Use the running local workbench's saved connection, never export its token or table names.
  const read = async (action, params = {}) => {
    const r = await fetch("http://127.0.0.1:15420/api/ontology", {
      method: "POST",
      redirect: "error",
      headers: { "x-ontology": "workbench", "content-type": "application/json" },
      body: JSON.stringify({ action, ...params }),
      signal: AbortSignal.timeout(40000),
    });
    assert.ok(r.ok, `${action} ${r.status}`);
    return r.json();
  };
  const active = [];
  for (const item of (await read("list")).models.filter((m) => !m.archived)) {
    const { connections } = await read("sources", { id: item.id });
    for (const c of connections.filter((x) => x.kind === "auto" && !x.disabled && x.ready))
      active.push({ id: item.id, source: c.id });
  }
  const selected = process.env.ONTOLOGY_M9_AUTO_SOURCE
    ? active.find((x) => x.source === process.env.ONTOLOGY_M9_AUTO_SOURCE)
    : active.length === 1
      ? active[0]
      : null;
  assert.ok(selected, "Specify one active connection in ONTOLOGY_M9_AUTO_SOURCE");
  const result = await read("source-probe", selected);
  const objects = Number(result.capability.match(/(\d+) 个对象/)?.[1]);
  assert.ok(objects > 0);
  report.services.auto = "existing connection, read-only";
  pass("Auto-Ontology 已登记连接只读扫描，未写日常模型，未发送给 AI", { objects });
}
async function checkScale() {
  const source = await seed(
    "批次验证",
    {
      concepts: [{ id: "batch", label: "批次", props: [prop("batchcode", "批次编号")] }],
      relations: [],
      measures: [{ id: "n", label: "批次总数", field: "batchcode", concept: "batch", fn: "count" }],
    },
    [["batch", { batchcode: "B0" }]],
  );
  const { id, bases } = source;
  const { id: targetId } = await post("create", { name: `批次读入 ${token}` });
  const input = { id: targetId, bases, revision: 1 };
  const stale = await post("catalog-scan", input);
  const base = bases[0],
    prefix = `q${token}`;
  const db = postgres(pg.href, { max: 1 });
  try {
    // Load only the newly created QA table. These synthetic rows exercise the actual
    // application read path and intentionally do not simulate 5000 human approvals.
    await db.begin(async (t) => {
      const [sample] =
        await t`select r.space_id,r.created_by,c.operation_id,c.author,c.node_id from busabase_records r inner join busabase_commits c on c.id=r.head_commit_id where r.base_id=${base}`;
      await t`insert into busabase_commits(id,space_id,base_id,target_type,node_id,operation_id,payload,operation,message,author)
        select ${`${prefix}c`}::text||i,${sample.space_id},${base},'base',${sample.node_id},${sample.operation_id},jsonb_build_object('batchcode','B'||i),'record_create','M9 fixture',${sample.author} from generate_series(1,5000) as i`;
      await t`insert into busabase_records(id,space_id,base_id,head_commit_id,status,created_by)
        select ${`${prefix}r`}::text||i,${sample.space_id},${base},${`${prefix}c`}::text||i,'active',${sample.created_by} from generate_series(1,5000) as i`;
    });
  } finally {
    await db.end();
  }
  await post(
    "import-apply",
    { id: targetId, revision: 1, run: stale.run, selected: stale.changes.map((d) => d.path) },
    true,
  );
  const a = await post("base-page", { id: targetId, bases }),
    b = await post("base-page", { id: targetId, bases, after: a.next });
  assert.equal(new Set([...a.rows, ...b.rows].flatMap((r) => r.values)).size, 40);
  const start = Date.now();
  const report = await post("catalog-scan", input);
  assert.equal(report.report.profiles[0].fields[0].distinct, 5001);
  const checked = await post("check", { id });
  assert.deepEqual(checked.issues, []);
  assert.equal(checked.check.counts.batch, 5001);
  const result = await post("query-ask", { id, intent: { metric: "n" } });
  assert.equal(result.value, 5001);
  pass("5001 行合成数据，真实表分页、来源变更拦截、目录画像、跨批校验及发布版计数", {
    elapsedMs: Date.now() - start,
    count: result.value,
  });
}
