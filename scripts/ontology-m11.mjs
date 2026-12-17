import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, openSync, closeSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import postgres from "postgres";

const build = readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
const trial = process.argv.includes("--trial"),
  probe = process.argv.includes("--probe-auto");
const host = "127.0.0.1",
  port = 15442,
  origin = "http://127.0.0.1:" + port;
const out = ".tmp/evidence/m11/" + build + "/" + (trial ? "trial" : "fixture") + "/";
mkdirSync(out, { recursive: true });
const pg = new URL(process.env.PG_DATABASE_URL),
  bucket = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(pg.pathname, "/ontology");
assert.equal(bucket.host, "127.0.0.1:19000");
assert.equal(bucket.protocol, "s3:");
const token = randomUUID();
const wkToken = trial ? process.env.ONTOLOGY_M11_WK_TOKEN : token;
const kb = trial ? process.env.ONTOLOGY_M11_WK_KB : "fixture";
const docId = trial ? process.env.ONTOLOGY_M11_WK_DOC : "qa-1";
assert.ok(wkToken && kb && docId, "Missing WeKnora QA scope");
const model = process.env.ONTOLOGY_AI_MODEL || "qwen2.5:3b";
const report = {
  build,
  started: new Date(),
  services: {
    weknora: trial ? "trial-18082" : "fixture",
    autoCatalog: "fixture",
    autoProbe: "skipped",
    ollama: model,
    postgres: "ontology_m11_qa",
    rustfs: "ontology-m11-qa",
  },
  checks: [],
};
const pass = (name, details = {}) => {
  console.log("PASS", name, details);
  report.checks.push({ name, ...details });
  writeFileSync(out + "report.json", JSON.stringify(report, null, 2) + "\n");
};
const text =
  "物料按物料编号唯一标识，质量问题按问题编号唯一标识。物料可涉及多个质量问题。M01 涉及 Q01。M02 不涉及 Q02。";
let changedText = "";
let purchasing = false;
const purchaseDocs = [
  "采购明细以订单号和行号作为复合业务键。采购明细金额必填。指标采购总额定义为采购明细金额的合计。",
  "采购明细金额选填。",
];
let version = 1,
  invalid = "",
  catalogVersion = 1,
  autoReads = 0;
const calls = [];
let extraRevision = 1,
  dualCalls = 0;
let removed = false,
  drift = false;
const synthetic = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const route = url.pathname;
  const send = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (route === "/v1/chat/completions") {
    if (req.headers.authorization !== "Bearer " + token) return send(403, {});
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const input = JSON.parse(raw);
    const data = JSON.parse(input.messages[1].content);
    if (
      input.model !== "qa-sim" ||
      input.response_format.type !== "json_schema" ||
      data.documents?.length !== 2 ||
      data.catalog?.length !== 2
    )
      return send(400, {});
    dualCalls++;
    const response = {
      entities: [
        { name: "采购明细", key: "订单号", description: "明细粒度" },
        { name: "供应商", key: "供方代码", description: "授权供方" },
      ],
      relations: [],
      metrics: [{ owner: "采购明细", name: "采购总额", field: "金额", fn: "sum" }],
    };
    return send(200, {
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify(response) } }],
    });
  }
  if (req.headers["x-api-key"] !== token) return send(403, {});
  calls.push(route);
  const ok = (data, total) => send(200, { success: true, data, total });
  if (route === "/api/datasources/dbs")
    return ok([
      { id: "qa", name: "QA" },
      { id: "vendors", name: "供方库" },
    ]);
  if (route === "/api/semantic-compilation/status")
    return send(200, { running: false, calculated: true });
  if (route === "/api/model/export") {
    let input = "";
    for await (const chunk of req) input += chunk;
    if (input === JSON.stringify({ databases: ["vendors"], format: "auto_ontology" }))
      return send(200, {
        data_layer: {
          databases: [
            {
              id: "vendors",
              schemas: [
                {
                  name: "supply",
                  tables: [
                    {
                      id: "vendor",
                      name: "供应商",
                      description: "v" + extraRevision,
                      pk: ["code"],
                      columns: [{ id: "code", name: "供方代码", type: "text", is_nullable: false }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        semantic_layer: { terms: [] },
      });
    if (
      req.method !== "POST" ||
      input !== JSON.stringify({ databases: ["qa"], format: "auto_ontology" })
    )
      return send(400, {});
    autoReads++;
    const table = (id, name, key) => ({
      id,
      name,
      description: "QA schema " + catalogVersion,
      pk: [id + "code"],
      columns: [{ id: id + "code", name: key, type: "text", is_nullable: false }],
    });
    return send(200, {
      data_layer: {
        databases: [
          {
            id: "qa",
            schemas: [
              {
                name: "quality",
                tables: purchasing
                  ? [
                      {
                        id: "line",
                        name: "采购明细",
                        description: "明细粒度",
                        pk: ["po", "seq"],
                        columns: [
                          { id: "seq", name: "行号", type: "text", is_nullable: false },
                          { id: "po", name: "订单号", type: "text", is_nullable: false },
                          { id: "amt", name: "金额", type: "numeric", is_nullable: true },
                        ],
                      },
                    ]
                  : [table("mat", "物料", "物料编号"), table("issue", "质量问题", "问题编号")],
              },
            ],
          },
        ],
      },
      semantic_layer: { terms: [] },
    });
  }
  if (!route.startsWith("/api/v1/")) return send(404, {});
  if (route === "/api/v1/knowledge-bases/supply")
    return ok({ id: "supply", tenant_id: 17, indexing_strategy: { graph_enabled: false } });
  if (route === "/api/v1/knowledge/supplydoc")
    return ok({
      id: "supplydoc",
      knowledge_base_id: "supply",
      tenant_id: 17,
      parse_status: "completed",
      enable_status: "enabled",
      title: "供方说明",
      file_type: "manual",
    });
  if (route === "/api/v1/chunks/by-id/supplyblock")
    return ok({
      id: "supplyblock",
      knowledge_id: "supplydoc",
      knowledge_base_id: "supply",
      tenant_id: 17,
      content: "供应商以供方代码唯一标识。",
      content_revision: 1,
      is_enabled: true,
      chunk_index: 0,
      start_at: 0,
    });
  const doc = (id) => ({
    id,
    knowledge_base_id: invalid === "kb" ? "outside" : "fixture",
    tenant_id: invalid === "tenant" ? 999 : 17,
    parse_status: "completed",
    enable_status: invalid === "disabled" || (removed && id === "qa-3") ? "disabled" : "enabled",
    updated_at: "2026-12-15T10:00:00Z",
    file_path: "private-location",
    file_type: "manual",
    title: "M9 QA " + id,
  });
  const part = (id) => ({
    id: "part-" + id,
    knowledge_id: invalid === "wrong" ? "other" : id,
    knowledge_base_id: "fixture",
    tenant_id: 17,
    content: purchasing
      ? (purchaseDocs[Number(id.slice(3)) - 1] ?? text)
      : version === 1 || id !== "qa-1"
        ? text
        : changedText || text + "更新。",
    content_revision: id === "qa-1" ? version : 1,
    is_enabled: invalid !== "off",
    chunk_index: 0,
    start_at: 0,
  });
  if (route === "/api/v1/knowledge-bases/fixture")
    return ok({ id: "fixture", tenant_id: 17, indexing_strategy: { graph_enabled: false } });
  if (route === "/api/v1/knowledge-bases/fixture/knowledge") {
    const q = url.searchParams.get("keyword") || "";
    const rows = Array.from({ length: 12 }, (_, i) => doc("qa-" + (i + 1))).filter(
      (d) => d.title.includes(q) && (!removed || d.id !== "qa-12") && (!drift || d.id !== "qa-11"),
    );
    const offset = (Number(url.searchParams.get("page")) - 1) * 10;
    return ok(rows.slice(offset, offset + 10), rows.length);
  }
  if (invalid === "timeout" && route.startsWith("/api/v1/knowledge/qa-")) return send(503, {});
  if (route.startsWith("/api/v1/knowledge/qa-")) return ok(doc(route.split("/").at(-1)));
  if (route.startsWith("/api/v1/chunks/by-id/part-qa-"))
    return ok(part(route.split("/").at(-1).slice(5)));
  if (route.startsWith("/api/v1/chunks/qa-")) return ok([part(route.split("/").at(-1))], 1);
  return send(404, {});
});

const admin = postgres(pg.href, { max: 1, onnotice() {} });
try {
  if (!(await admin`select 1 from pg_database where datname='ontology_m11_qa'`).length)
    await admin`create database ontology_m11_qa`;
} finally {
  await admin.end();
}
pg.pathname = "/ontology_m11_qa";
bucket.pathname = "/ontology-m11-qa";
assert.ok(!(await fetch(origin).catch(() => null)), "QA port in use");
synthetic.listen(0, host);
await once(synthetic, "listening");
const endpoint = "http://" + host + ":" + synthetic.address().port;
const env = {
  ...process.env,
  PG_DATABASE_URL: pg.href,
  STORAGE_URL: bucket.href,
  ONTOLOGY_LOCAL: "1",
  ONTOLOGY_TEAM: "0",
  ONTOLOGY_READ_ONLY: "0",
  ONTOLOGY_AI_MODEL: model,
  NEXT_TELEMETRY_DISABLED: "1",
  ONTOLOGY_SOURCE_M11AUTO: token,
  ONTOLOGY_INFERENCE_QASIM: token,
  ONTOLOGY_INFERENCE_PROFILES: JSON.stringify([
    {
      id: "sim",
      provider: "OpenAI-compatible",
      url: endpoint + "/v1/chat/completions",
      credentialRef: "ONTOLOGY_INFERENCE_QASIM",
      model: "qa-sim",
    },
  ]),
  ONTOLOGY_SOURCE_M11WK: wkToken,
  ONTOLOGY_CONNECTIONS: JSON.stringify([
    {
      kind: "auto",
      id: "qaauto",
      endpoint,
      credentialRef: "ONTOLOGY_SOURCE_M11AUTO",
      scopes: ["qa", "vendors"],
    },
    {
      kind: "weknora",
      id: "qawk",
      endpoint: trial ? "http://127.0.0.1:18082" : endpoint,
      credentialRef: "ONTOLOGY_SOURCE_M11WK",
      auth: trial ? "bearer" : "api-key",
      tenant: trial ? "" : "17",
      scopes: [kb],
    },
    {
      kind: "weknora",
      id: "contract",
      endpoint,
      credentialRef: "ONTOLOGY_SOURCE_M11AUTO",
      tenant: "17",
      scopes: ["fixture", "supply"],
    },
  ]),
};
delete env.ONTOLOGY_M11_WK_TOKEN;
let app, browser, page, id, source;
const call = async (action, params = {}, refusal) => {
  const r = await fetch(origin + "/api/ontology", {
    method: "POST",
    headers: { "x-ontology": "workbench", "content-type": "application/json" },
    body: JSON.stringify({ id, action, ...params }),
    signal: AbortSignal.timeout(170000),
  });
  const body = await r.json();
  assert.ok(!JSON.stringify(body).includes(wkToken) && !JSON.stringify(body).includes(token));
  if (refusal) {
    assert.ok([409, 422].includes(r.status), action + " expected refusal " + r.status);
    assert.match(body.error, refusal);
    return;
  }
  assert.ok(r.ok, action + " " + r.status + " " + body.error);
  return body;
};
const snap = (name) => page.screenshot({ path: out + name + ".png", fullPage: true });
const button = (name) => page.getByRole("button", { name, exact: typeof name === "string" });
const click = async (action, locator) => {
  const result = page.waitForResponse(
    (r) =>
      r.url() === origin + "/api/ontology" &&
      r.request().method() === "POST" &&
      r.request().postDataJSON().action === action,
    { timeout: 180000 },
  );
  await locator.click();
  const r = await result;
  const data = await r.json();
  assert.ok(r.ok(), action + " " + data.error);
  return data;
};
try {
  const bootstrap = spawnSync(process.execPath, ["scripts/ontology-bootstrap.mjs"], {
    env,
    windowsHide: true,
    encoding: "utf8",
  });
  assert.equal(bootstrap.status, 0, "QA bootstrap failed");
  const fd = openSync(".tmp/m11-server.log", "a");
  app = spawn(
    process.execPath,
    ["../../node_modules/next/dist/bin/next", "start", "--hostname", host, "-p", String(port)],
    {
      cwd: "apps/busabase",
      windowsHide: true,
      env,
      stdio: ["ignore", fd, fd],
    },
  );
  closeSync(fd);
  for (let i = 0; i < 100; i++) {
    await delay(200);
    assert.equal(app.exitCode, null);
    if ((await fetch(origin + "/ontology").catch(() => null))?.ok) break;
  }
  const created = await call("create", { name: "协同质检 " + randomUUID().slice(0, 8) });
  id = created.id;
  const add = async (name, config) => (await call("source-add", { name, config })).source;
  const auto = await add("质检目录（契约测试）", {
    kind: "auto",
    profile: "qaauto",
    database: "qa",
  });
  const fixture = await add("分页测试", { kind: "weknora", profile: "contract", kb: "fixture" });
  source = await add("质检文档", { kind: "weknora", profile: "qawk", kb });
  const f = { source: fixture };
  const startSync = (key = randomUUID()) => call("wk-sync-start", { ...f, key });
  const stepSync = (job) => call("wk-sync-step", { ...f, job });
  const drain = async (job) => {
    let r;
    for (let i = 0; i < 32; i++) {
      r = await stepSync(job);
      if (r.state === "done") return r;
      assert.equal(r.state, "queued", JSON.stringify(r));
    }
    throw Error("sync never reached a terminal state");
  };
  const keySync = randomUUID();
  const initial = await startSync(keySync);
  assert.equal((await startSync()).id, initial.id);
  const worker = await promisify(execFile)(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "scripts/ontology-worker.mts",
      "--once",
      "--model=" + id,
    ],
    { env, windowsHide: true, timeout: 60000 },
  );
  assert.match(worker.stdout, /queued/);
  assert.equal((await call("wk-sync-status", f)).page, 2);
  const partial = await stepSync(initial.id);
  invalid = "timeout";
  const failed = await stepSync(initial.id);
  assert.equal(failed.state, "failed");
  assert.equal(failed.checkpoint, partial.checkpoint);
  invalid = "";
  assert.equal(
    (await call("wk-sync-retry", { ...f, job: initial.id })).checkpoint,
    partial.checkpoint,
  );
  const first = await drain(initial.id);
  assert.equal(first.counts.added, 12);
  assert.equal(first.watermark, "2026-12-15T10:00:00Z");
  assert.equal((await startSync(keySync)).id, initial.id);
  const repeated = await drain((await startSync()).id);
  assert.equal(repeated.counts.unchanged, 12);
  if (!trial) {
    const schedule = await call("wk-sync-schedule", { ...f, minutes: 15 });
    assert.equal(schedule.minutes, 15);
    assert.equal(schedule.last.counts.added, 12);
    assert.equal((await call("wk-sync-tick", f)).state, "idle");
    const dbSchedule = postgres(pg.href, { max: 1 });
    try {
      await dbSchedule`update ont_jobs set lease_until=now()-interval '1 minute' where kind='wk-clock' and model_id=${id}`;
      const timed = await promisify(execFile)(
        process.execPath,
        [
          "--conditions=react-server",
          "--import",
          "tsx",
          "scripts/ontology-worker.mts",
          "--once",
          "--model=" + id,
        ],
        { env, windowsHide: true, timeout: 60000 },
      );
      assert.match(timed.stdout, /queued/);
      const active = await call("wk-sync-status", f);
      assert.equal(active.state, "queued");
      assert.equal((await call("wk-sync-tick", f)).state, "idle");
      assert.equal((await drain(active.id)).counts.unchanged, 12);
      assert.equal((await call("wk-sync-schedule", { ...f, minutes: 0 })).minutes, 0);
      pass("M14 定时同步、到期触发、去重、变更通知和停用");
    } finally {
      await dbSchedule.end();
    }
  }
  assert.deepEqual(repeated.changes, []);
  const unstable = await startSync();
  await stepSync(unstable.id);
  drift = true;
  assert.equal((await stepSync(unstable.id)).error, "SOURCE_CHANGED");
  drift = false;
  assert.equal((await call("wk-sync-retry", { ...f, job: unstable.id })).checkpoint, 0);
  await call("wk-sync-cancel", { ...f, job: unstable.id });
  assert.equal((await stepSync(unstable.id)).state, "cancelled");
  version = 2;
  removed = true;
  const delta = await drain((await startSync()).id);
  assert.deepEqual(delta.counts, { updated: 1, unchanged: 9, removed: 1, disabled: 1, added: 0 });
  const dbSync = postgres(pg.href, { max: 1 });
  try {
    const [entry] = await dbSync`select input,outcome from ont_jobs where id=${delta.id}`;
    assert.ok(!JSON.stringify(entry).includes("M01"));
    assert.ok(!JSON.stringify(entry).includes("M9 QA"));
  } finally {
    await dbSync.end();
  }
  version = 1;
  removed = false;
  pass("分页同步、检查点重试、漂移重扫、重复与删除停用检测，数据库不保存正文", {
    checkpoint: first.checkpoint,
    unchanged: repeated.counts.unchanged,
    delta: delta.counts,
  });
  const a = await call("wk-documents", f),
    b = await call("wk-documents", { ...f, page: 2 });
  assert.equal(a.items.length, 10);
  assert.equal(b.items.length, 2);
  assert.ok(a.more && !b.more);
  assert.equal((await call("wk-documents", { ...f, keyword: "qa-12" })).total, 1);
  assert.equal((await call("wk-documents", { ...f, keyword: "nonexistent" })).total, 0);
  assert.ok(!JSON.stringify(a).includes("private-location"));
  const picks = ["qa-1", "qa-2"].map((document) => ({
    document,
    chunk: "part-" + document,
    revision: 1,
  }));
  const batch = await call("wk-preview", { ...f, picks });
  assert.equal(batch.windows.length, 2);
  await call("wk-preview", { ...f, picks: [picks[0], picks[0]] }, /重复/);
  await call("wk-preview", { ...f, picks: [...picks, ...picks, ...picks] }, /picks/);
  await call("wk-chunks", { ...f, document: "../x" }, /document/);
  for (invalid of ["kb", "tenant"]) await call("wk-documents", f, /SCOPE_DENIED/);
  invalid = "disabled";
  await call("wk-chunks", { ...f, document: "qa-1" }, /DOCUMENT_INACTIVE/);
  invalid = "wrong";
  await call("wk-chunks", { ...f, document: "qa-1" }, /SCOPE_DENIED/);
  invalid = "off";
  await call("wk-preview", { ...f, picks }, /SCOPE_DENIED/);
  invalid = "";
  version = 2;
  await call("wk-preview", { ...f, picks }, /EVIDENCE_CHANGED/);
  version = 1;
  const stopped = await startSync();
  await call("source-toggle", { ...f, disabled: true });
  await call("wk-sync-step", { ...f, job: stopped.id }, /SOURCE_DISABLED/);
  await call("wk-documents", f, /SOURCE_DISABLED/);
  pass("目录契约与授权拒绝", {
    pages: [10, 2],
    batch: 2,
    invalid: ["tenant", "kb", "disabled", "document", "chunk", "revision", "revoked"],
  });
  const docs = await call("wk-documents", { source, keyword: "M9 QA" });
  const doc = docs.items.find((v) => v.id === docId);
  assert.ok(doc?.ready, "QA document not available");
  const parts = await call("wk-chunks", { source, document: docId });
  assert.ok(parts.items[0].ready && !JSON.stringify(parts).includes("M01"));
  const pick = { document: docId, chunk: parts.items[0].id, revision: parts.items[0].revision };
  const errors = [];
  browser = await chromium.launch({ channel: "msedge", headless: true });
  page = await browser.newPage({ viewport: { width: 1460, height: 945 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) =>
    d.type() === "prompt" ? d.accept("复核关系方向后重新提交") : d.accept(),
  );
  page.setDefaultTimeout(22000);
  await page.goto(origin + "/ontology?open=" + created.namespace + "&discovery=1");
  await button("选用目录并浏览 WeKnora").click();
  assert.equal(await page.getByLabel("扫描或导入").inputValue(), auto);
  await page
    .getByLabel("业务建模需求")
    .fill(
      "保留物料和质量问题两个对象及对应业务键。物料按物料编号唯一标识，质量问题按问题编号唯一标识。添加一个关系，物料涉及多个质量问题，关系名为涉及，反向名为影响。无需指标。",
    );
  assert.equal(await page.getByLabel("建模文档").inputValue(), source);
  await page.getByText("增量同步与变更建议", { exact: true }).click();
  await click("wk-sync-start", button("同步知识库"));
  await page.getByText(/同步完成 · 检查点/).waitFor({ timeout: 45000 });
  const scan = await call("wk-sync-status", { source });
  assert.equal(scan.state, "done");
  assert.ok(scan.counts.added > 0);
  await snap("09-sync");
  await page
    .getByLabel(/新增 · .*分块 1 · 修订/)
    .first()
    .check();
  await click("wk-preview", button(/核对变更片段/));
  await page
    .getByText(/M01 涉及 Q01/)
    .first()
    .waitFor();
  await button("移除片段").click();
  await page.getByLabel("建模文档").selectOption(source);
  pass("Edge 授权知识库同步", {
    documents: scan.documents,
    blocks: scan.blocks,
    checkpoint: scan.checkpoint,
  });
  await page.getByLabel("搜索知识库文档").fill("M9 QA");
  await click("wk-documents", button("搜索"));
  const entry = page.locator(".wk-entry").filter({ hasText: doc.title }).first();
  await click("wk-chunks", entry.getByRole("button", { name: "选择分块" }));
  await page
    .locator(".wk-browser")
    .getByLabel(/分块 1 ·/)
    .first()
    .check();
  await snap("01-select");
  await page.setViewportSize({ width: 390, height: 844 });
  await snap("02-mobile");
  assert.ok(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    "mobile overflow",
  );
  await page.setViewportSize({ width: 1460, height: 945 });
  const checked = await click("wk-preview", button("核对所选原文"));
  assert.equal(checked.windows[0].change, "new");
  assert.match(checked.windows[0].text, /M01 涉及 Q01/);
  await page
    .getByText(/M01 涉及 Q01/)
    .first()
    .waitFor();
  assert.ok(await button("生成 AI 建模建议").isDisabled());
  if (!trial) await page.getByLabel(/后台生成 ·/).check();
  await page.getByLabel(/确认将需求/).check();
  await snap("03-context");
  let preview;
  if (trial) preview = await click("ai-preview", button("生成 AI 建模建议"));
  else {
    const start = Date.now();
    // Simulate a catalog revision between queueing and the worker read.
    let driftNext = true;
    await page.route("**/api/ontology", async (route) => {
      const req = route.request();
      if (req.method() === "POST" && req.postDataJSON().action === "ai-step" && driftNext) {
        driftNext = false;
        catalogVersion = 2;
        try {
          const response = await route.fetch();
          await route.fulfill({ response });
        } finally {
          catalogVersion = 1;
        }
      } else await route.continue();
    });
    const queue = await click("ai-queue", button("提交后台建模任务"));
    await page.getByText("后台建模任务", { exact: true }).waitFor();
    await button("重试建模").waitFor({ timeout: 60000 });
    const interrupted = (await call("ai-jobs")).find((j) => j.id === queue.id);
    assert.equal(interrupted.state, "failed");
    assert.equal(interrupted.error, "SOURCE_CHANGED");
    assert.equal((await call("get")).model.draft.concepts.length, 0);
    await page.unroute("**/api/ontology");
    await page.reload();
    await page.getByRole("heading", { name: "建模建议", exact: true }).waitFor();
    await click("ai-retry", button("重试建模"));
    await button("查看建模结果").waitFor({ timeout: 165000 });
    const jobs = await call("ai-jobs");
    assert.equal(jobs.filter((j) => j.id === queue.id && j.state === "done").length, 1);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].attempt, 2);
    await snap("17-task");
    preview = await click("ai-result", button("查看建模结果"));
    const cancel = await call("ai-queue", {
      key: randomUUID(),
      revision: 1,
      goal: "只需物料和质量问题",
      source: auto,
      consent: true,
    });
    assert.equal((await call("ai-cancel", { job: cancel.id })).state, "cancelled");
    assert.equal((await call("ai-step", { job: cancel.id })).state, "cancelled");
    pass("M13 来源变化时不生成草稿，恢复来源后同一任务重试成功，已取消的任务不会执行");
    pass("M13 Edge 一次提交、刷新恢复任务和复核结果", {
      attempts: jobs[0].attempt,
      ms: Date.now() - start,
    });
  }
  const { model: body, ai } = preview.report;
  assert.equal(ai.provider, "Ollama");
  assert.equal(ai.catalog.kind, "auto");
  assert.equal(ai.documents[0].document, docId);
  assert.equal(body.concepts.length, 2);
  assert.equal((await call("get")).model.draft.concepts.length, 0);
  const from = body.concepts.find((c) => c.label === "物料"),
    to = body.concepts.find((c) => c.label === "质量问题");
  const link = body.relations.find((r) => r.from === from.id && r.to === to.id);
  assert.ok(link, "missing link from material to issue");
  const byId = (id) => ai.basis.find((b) => b.id === id);
  assert.ok(byId(from.id).column && byId(from.id).matches.length);
  assert.ok(byId(from.props[0].id).column && byId(from.props[0].id).matches.length);
  assert.deepEqual(
    byId(link.id).dependencies.map((d) => d.column),
    [byId(from.id).column, byId(to.id).column],
  );
  assert.ok(byId(link.id).matches.length);
  const proof = page
    .locator(".oi-compare tr")
    .filter({ hasText: link.label })
    .filter({ hasText: "关联目录" })
    .first();
  await proof.locator("summary").first().click();
  await proof
    .getByRole("button", { name: /文档 1 ·/ })
    .first()
    .click();
  await proof.locator(".oi-quote").filter({ hasText: link.label }).waitFor();
  await snap("12-joint");
  pass("Edge 对象、属性与关系逐项关联目录和原句", {
    mapped: ai.basis.filter((b) => b.column && b.matches.length).length,
    relationColumns: byId(link.id).dependencies.length,
  });
  const selected = preview.changes.filter((d) => d.state === "add").map((d) => d.path);
  const apply = { run: preview.run, revision: 1, selected };
  catalogVersion = 2;
  await call("import-apply", apply, /目录已更新/);
  catalogVersion = 1;
  await call("source-toggle", { source, disabled: true });
  await call("import-apply", apply, /SOURCE_DISABLED/);
  await call("source-toggle", { source, disabled: false });
  await button("仅选全部新增").click();
  for (const checkbox of await page.getByLabel(/已复核文档冲突/).all()) await checkbox.check();
  await snap("04-model");
  const saved = await click("import-apply", button(/应用至草稿/));
  await page.getByText(/已采纳 .* 项至草稿/).waitFor();
  const repeat = await call("wk-preview", { source, picks: [pick] });
  assert.equal(repeat.windows[0].change, "unchanged");
  const recheck = async () =>
    (await call("ai-recheck", { run: preview.run })).changes.map((x) => x.state);
  assert.deepEqual(await recheck(), ["unchanged", "unchanged"]);
  catalogVersion = 3;
  assert.deepEqual(await recheck(), ["changed", "unchanged"]);
  catalogVersion = 1;
  await call("source-toggle", { source, disabled: true });
  assert.deepEqual(await recheck(), ["unchanged", "unavailable"]);
  await call("source-toggle", { source, disabled: false });
  if (!trial) {
    version = 2;
    assert.deepEqual(await recheck(), ["unchanged", "changed"]);
    assert.equal(
      (await call("wk-preview", { source, picks: [{ ...pick, revision: 2 }] })).windows[0].change,
      "changed",
    );
    version = 1;
    pass("模拟原文修订变更被识别，恢复原修订继续测试");
  }
  assert.ok(autoReads > 1 && calls.every((x) => !x.includes("reset") && !x.includes("/import")));
  pass("Edge 搜索、勾选、合并目录与原文、本机推理、双来源重验和采纳", {
    namespace: created.namespace,
    objects: body.concepts.map((c) => c.label),
    relation: link.label,
    source: ai.catalog.kind,
    model: ai.model,
    catalogDigest: ai.catalog.digest,
    documentDigest: ai.documents[0].digest,
  });
  await page.locator(".on-workflow summary").click();
  await button(/核实数据映射/).click();
  await page.reload();
  await page.getByRole("heading", { name: "数据映射", exact: true }).waitFor();
  const { revision } = await click("provision", button("生成表与关系"));
  assert.equal(revision, saved.revision + 1);
  await page.getByText(/已回读 Base 表和字段标识/).waitFor();
  assert.deepEqual((await click("check", button("检查数据"))).issues, []);
  pass("M13 映射步骤刷新恢复、实际建表和校验");
  const mapName = "映射验收" + randomUUID().slice(0, 7);
  const mapDraft = {
    concepts: [
      {
        id: "sample",
        label: mapName,
        props: [{ id: "testcode", label: "编号", kind: "text", required: true, key: true }],
      },
    ],
    relations: [],
  };
  const seedMap = await call("create", { name: mapName + "来源", draft: mapDraft });
  const original = await call("provision", { id: seedMap.id, revision: 1 });
  const target = await call("create", { name: mapName + "目标", draft: mapDraft });
  await page.goto(origin + "/ontology?open=" + target.namespace);
  await button("数据映射").click();
  await button("匹配已有业务表").click();
  await button("应用建议到编辑区").click();
  assert.equal(
    await page.getByLabel("绑定 " + mapName).inputValue(),
    original.draft.concepts[0].base,
  );
  assert.equal((await call("get", { id: target.id })).model.draft.concepts[0].base, "");
  const validation = await click("check", button("检查数据"));
  assert.deepEqual(validation.issues, []);
  await snap("10-mapping");
  pass("Edge 自动映射仅修改编辑区，校验已匹配的表和业务键");
  await page.goto(origin + "/ontology?open=" + created.namespace);
  await page.reload();
  await button("审阅与版本").click();
  await page.getByText("AI 建模依据与采纳记录").click();
  await click("ai-recheck", button("检查来源变化"));
  await page.getByText(/文档 1 · 与采纳时一致/).waitFor();
  await snap("07-recheck");
  pass("采纳后按来源检查目录与原文，变化及不可用状态分开呈现");
  const rejected = await click("submit", button("提交审阅"));
  await click("reject", button("退回"));
  await page.getByText(/已退回 · 复核关系方向后重新提交/).waitFor();
  const returned = await call("get");
  const decisions = returned.decisions;
  const rejectedEntry = decisions.find((d) => d.cr === rejected.cr);
  assert.ok(rejectedEntry.actor && rejectedEntry.submittedBy && rejectedEntry.updatedAt);
  await call("publish", { revision: returned.model.revision, cr: rejected.cr }, /审阅版本/);
  await click("submit", button("提交审阅"));
  await button("确认并发布").waitFor();
  assert.equal((await call("get")).model.active, 0);
  await click("publish", button("确认并发布"));
  await page.getByText("v1 已发布", { exact: true }).first().waitFor();
  const v1 = await click("ai-history", page.getByText("v1 发布时的建模依据", { exact: true }));
  assert.equal(v1[0].run, preview.run);
  assert.equal(v1[0].ai.catalog.digest, ai.catalog.digest);
  await call("ai-history", { version: 2 }, /发布版本/);
  await snap("13-review");
  pass("Edge 退回、失效审批、再提交、发布版本和采纳记录关联", {
    actorRecorded: !!rejectedEntry.actor,
    version: 1,
  });
  const key = (c) => c.props.find((p) => p.key).id;
  for (const [c, v] of [
    [to, "Q01"],
    [to, "Q02"],
    [from, "M01"],
    [from, "M02"],
  ])
    await call("write", { version: 1, concept: c.id, values: { [key(c)]: v } });
  await page.reload();
  await button("文档与证据").click();
  await page.getByLabel("证据来源").selectOption(source);
  await button("浏览知识库文档").click();
  await page.getByRole("checkbox", { name: doc.title, exact: true }).first().check();
  if (link.label !== "涉及")
    await page.getByLabel(link.label + "同义词", { exact: true }).fill("涉及");
  const sample = await click("extract-preview", button("试抽取"));
  assert.ok(sample.samples[0].matches.some((x) => x.claim.polarity === "negative"));
  await click("extract-run", button("生成候选"));
  const card = page.locator("article").filter({ hasText: "M01 涉及 Q01" }).first();
  await card.getByRole("button", { name: "提交复核" }).waitFor();
  await click("candidate-decide", card.getByRole("button", { name: "提交复核" }));
  const question = "M01 的文档证据";
  assert.equal((await call("query-ask", { question })).status, "unanswerable");
  await click("candidate-approve", card.getByRole("button", { name: "批准并合并事实" }));
  await page.locator(".on-workflow summary").click();
  await button(/查询发布版/).click();
  await page.getByLabel("业务问题").fill(question);
  const plan = await click("query-plan", button("生成计划"));
  assert.equal(plan.compiled.format, "ontology.read.v1");
  assert.deepEqual(
    plan.compiled.steps.map((s) => s.operation),
    ["root", "relations", "evidence"],
  );
  await page
    .getByLabel("只读执行步骤")
    .getByText(/核实来源权限/)
    .waitFor();
  assert.equal(plan.plan.evidence, true);
  assert.ok(plan.plan.root);
  assert.equal(plan.engine, "model");
  await page.getByText("查看结构化查询计划").click();
  await snap("05-plan");
  const result = await click("query-execute", button("执行计划"));
  assert.equal(result.planHash, plan.planHash);
  assert.equal(result.compiledHash, plan.compiledHash);
  assert.equal(result.receipt.engine, plan.engine);
  assert.equal(result.receipt.citations, 1);
  await page.getByText(/执行回执 · v1/).click();
  await page.getByText("编译摘要 " + plan.compiledHash, { exact: true }).waitFor();
  pass("签名计划与执行回执一致，原文范围已核对", {
    format: plan.compiled.format,
    steps: plan.compiled.steps.map((s) => s.operation),
    receipt: result.receipt,
    compiledHash: result.compiledHash,
  });
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].document, docId);
  assert.equal(plan.compiled.retrieval.scope, "result");
  assert.equal(plan.compiled.retrieval.verify, "live");
  assert.equal(result.citations[0].source, source);
  assert.equal(result.citations[0].revision, String(pick.revision));
  assert.ok(result.citations[0].assertion);
  const quote = result.citations[0];
  assert.equal(checked.windows[0].text.slice(quote.start, quote.end), quote.text);
  pass("M12 approved claim and live evidence range rechecked", {
    revision: quote.revision,
    start: quote.start,
    end: quote.end,
    scope: plan.compiled.retrieval.scope,
  });
  await page.getByText(/已核验的文档引用 1 条/).waitFor();
  const negative = await call("query-ask", { question: "M02 的文档证据" });
  assert.equal(negative.status, "unanswerable");
  assert.equal(negative.citations.length, 0);
  assert.match(result.citations[0].text, /M01 涉及 Q01/);
  await button(/· 回查原文/)
    .first()
    .click();
  await page.locator("blockquote").filter({ hasText: "M01 涉及 Q01" }).waitFor();
  await snap("06-answer");
  await call("query-execute", { trace: plan.trace, signature: plan.signature }, /计划/);
  if (!trial) {
    invalid = "disabled";
    assert.equal((await call("query-ask", { question })).status, "unanswerable");
    invalid = "";
    version = 2;
    assert.equal((await call("query-ask", { question })).status, "unanswerable");
    version = 1;
    pass("模拟远端文档停用和修订后均不再引用旧证据");
    changedText = text.replace(
      "物料可涉及多个质量问题。",
      link.many ? "物料只能涉及一个质量问题。" : "物料可以涉及多个质量问题。",
    );
    version = 3;
    const syncAgain = async () => {
      const start = await call("wk-sync-start", { source, key: randomUUID() });
      for (let i = 0; i < 32; i++) {
        const r = await call("wk-sync-step", { source, job: start.id });
        if (r.state === "done") return r;
        assert.equal(r.state, "queued");
      }
      throw Error("sync timeout");
    };
    const current = (await call("get")).model;
    const first = await syncAgain();
    assert.equal(first.counts.updated, 1);
    const latest = await syncAgain();
    assert.equal(latest.counts.updated, 0);
    const args = { source, job: latest.id, revision: current.revision };
    await call("wk-sync-impact", { ...args, job: first.id }, /最新完成/);
    await call("wk-sync-impact", { ...args, revision: undefined }, /草稿已更新/);
    const impact = await call("wk-sync-impact", args);
    const path = link.id + "/many";
    const row = impact.rows.find((r) => r.path === path);
    assert.equal(row?.state, "review", JSON.stringify(impact.rows));
    assert.equal(changedText.slice(row.proof.start, row.proof.end), row.excerpt);
    const accept = { ...args, key: impact.key, pinned: impact.pinned, selected: [path] };
    await call("wk-sync-apply", { ...accept, selected: [link.id + "/from"] }, /可采纳/);
    await call("wk-sync-apply", { ...accept, pinned: "0".repeat(64) }, /预览已失效/);
    version = 4;
    await call("wk-sync-apply", accept, /EVIDENCE_CHANGED/);
    version = 3;
    catalogVersion = 2;
    await call("wk-sync-apply", accept, /目录已更新/);
    catalogVersion = 1;
    await call("source-toggle", { source, disabled: true });
    await call("wk-sync-apply", accept, /SOURCE_DISABLED/);
    await call("source-toggle", { source, disabled: false });
    await page.goto(origin + "/ontology?open=" + created.namespace + "&discovery=1");
    await button("选用目录并浏览 WeKnora").click();
    await page.getByText("增量同步与变更建议", { exact: true }).click();
    await page.getByLabel(/涉及.*多值/).check();
    await snap("11-impact");
    const accepted = await click("wk-sync-apply", button("采纳文档变更（1）"));
    assert.equal(accepted.revision, current.revision + 1);
    await call("wk-sync-apply", accept, /草稿已更新/);
    const after = await call("get");
    assert.equal(after.model.active, 1);
    assert.equal(
      after.history.find((v) => v.version === 1).body.relations.find((r) => r.id === link.id).many,
      link.many,
    );
    assert.equal(after.model.draft.relations.find((r) => r.id === link.id).many, !link.many);
    assert.deepEqual(after.model.draft.concepts, current.draft.concepts);
    const history = await call("ai-history");
    const audit = history.find((r) => r.run === preview.run).adjustments[0];
    assert.equal(audit.fields[0].path, path);
    assert.ok(!JSON.stringify(audit).includes("M01"));
    assert.equal(audit.evidence.revision, "3");
    assert.equal((await call("ai-history", { version: 1 }))[0].adjustments?.length ?? 0, 0);
    pass("Edge 连续同步后保留待审变更、原文定位、目录和修订重验、单字段采纳及防重放", {
      path,
      active: after.model.active,
      revision: accepted.revision,
      before: row.current,
      after: row.proposed,
    });
    version = 1;
  }
  await call("source-toggle", { source, disabled: true });
  assert.equal((await call("query-ask", { question })).status, "unanswerable");
  await call("source-toggle", { source, disabled: false });
  assert.deepEqual(errors, []);
  pass("独立发布步骤、文档勾选抽取、批准前后及撤权、中文计划与引用", {
    version: 1,
    revision,
    question,
    planHash: plan.planHash,
    engine: result.engine,
    citations: result.citations.length,
    negativeCitations: negative.citations.length,
    edge: browser.version(),
  });
  if (probe) {
    const read = async (action, params = {}) => {
      const r = await fetch("http://127.0.0.1:15420/api/ontology", {
        method: "POST",
        redirect: "error",
        headers: { "x-ontology": "workbench", "content-type": "application/json" },
        body: JSON.stringify({ action, ...params }),
        signal: AbortSignal.timeout(40000),
      });
      assert.ok(r.ok);
      return r.json();
    };
    const live = [];
    for (const item of (await read("list")).models.filter((m) => !m.archived)) {
      const data = await read("sources", { id: item.id });
      for (const c of data.connections.filter((x) => x.ready && !x.disabled && x.kind === "auto"))
        live.push({ id: item.id, source: c.id });
    }
    const scope = process.env.ONTOLOGY_M11_AUTO_SOURCE
      ? live.find((c) => c.source === process.env.ONTOLOGY_M11_AUTO_SOURCE)
      : live.length === 1
        ? live[0]
        : null;
    assert.ok(scope, "Choose a single Auto source");
    const readback = await read("source-probe", scope);
    const objects = Number(readback.capability.match(/(\d+) 个对象/)?.[1]);
    assert.ok(objects > 0);
    report.services.autoProbe = "read-only, separate from fixture";
    pass("日常工作台仅核对 Auto-Ontology 已授权目录读取", { objects });
  }
  if (!trial) {
    purchasing = true;
    const purchase = await call("create", { name: "采购明细联合验证 " + randomUUID().slice(0, 8) });
    id = purchase.id;
    const catalog = await add("采购目录", { kind: "auto", profile: "qaauto", database: "qa" });
    const library = await add("采购规范", { kind: "weknora", profile: "contract", kb: "fixture" });
    const proof = await call("wk-preview", { source: library, picks });
    const documents = proof.windows.map(({ evidence: e, fingerprint }) => ({
      source: e.source,
      document: e.document,
      chunk: e.chunk,
      start: e.start,
      fingerprint,
    }));
    const proposal = await call("ai-preview", {
      source: catalog,
      documents,
      consent: true,
      revision: 1,
      goal: "只保留采购明细一个对象，业务键为订单号和行号。采购总额对金额求和。不要建立关系。",
    });
    const { model: structure, ai: provenance } = proposal.report;
    const line = structure.concepts[0];
    const keys = line.props.filter((p) => p.key);
    assert.deepEqual(
      keys.map((p) => p.label),
      ["订单号", "行号"],
    );
    const amount = line.props.find((p) => p.label === "金额");
    const total = structure.measures.find((m) => m.label === "采购总额");
    assert.equal(total.fn, "sum");
    assert.equal(total.field, amount.id);
    const evidence = provenance.basis.find((b) => b.id === amount.id);
    assert.ok(evidence.conflict && evidence.column);
    assert.deepEqual(
      evidence.rules.map((r) => r.match.index),
      [0, 1],
    );
    const metricProof = provenance.basis.find((b) => b.id === total.id);
    assert.ok(metricProof.dependencies.some((d) => d.column === evidence.column));
    assert.ok(metricProof.rules.some((r) => r.label.includes("合计")));
    const selected = proposal.changes
      .filter((d) => d.state === "add")
      .map((d) => d.path)
      .reverse();
    const input = { run: proposal.run, revision: 1, selected };
    const acknowledged = provenance.basis.filter((b) => b.conflict).map((b) => b.id);
    await call("import-apply", input, /文档冲突/);
    await call(
      "import-apply",
      { ...input, acknowledged, selected: selected.filter((p) => p !== keys[1].id + "/*") },
      /复合业务键/,
    );
    purchaseDocs[1] += "更新。";
    await call("import-apply", { ...input, acknowledged }, /原文已变化/);
    purchaseDocs[1] = "采购明细金额选填。";
    const adoption = await call("import-apply", {
      ...input,
      acknowledged,
      reason: "保留目录约束，金额允许留空",
    });
    const standard = JSON.parse(readFileSync("docs/ontology/examples/m15-purchase.json", "utf8"));
    const quality = (await call("ai-history", { standard }))[0].evaluation;
    assert.equal(quality.precision, 1);
    assert.equal(quality.recall, 1);
    assert.equal(quality.adoption, 1);
    assert.ok(evidence.confidence.score <= 25);
    pass("M15 采购固定样本与冲突评分", { ...quality, conflictScore: evidence.confidence.score });
    const bound = await call("provision", { revision: adoption.revision });
    const publish = async (revision) => {
      const { cr } = await call("submit", { revision });
      return call("publish", { revision, cr });
    };
    await publish(bound.revision);
    const writeLine = (seq, amt, refusal) =>
      call(
        "write",
        {
          version: 1,
          concept: line.id,
          values: { [keys[0].id]: "PO-1", [keys[1].id]: seq, [amount.id]: amt },
        },
        refusal,
      );
    await writeLine("1", 120);
    await writeLine("2", 80);
    await writeLine("2", 900, /业务键重复/);
    const aggregation = await call("query-plan", { question: "采购总额" });
    assert.equal(aggregation.compiled.engine, "postgres");
    assert.equal(aggregation.compiled.steps[0].operation, "aggregate");
    const sum = await call("query-execute", {
      trace: aggregation.trace,
      signature: aggregation.signature,
    });
    assert.equal(sum.compiledHash, aggregation.compiledHash);
    assert.equal(sum.receipt.matched, 2);
    assert.equal(sum.receipt.returned, 2);
    assert.equal(sum.value, 200, JSON.stringify(sum));
    const state = (await call("get")).model;
    state.draft.concepts[0].description = "按订单号和行号核对采购明细";
    state.draft.measures.find((m) => m.id === total.id).aliases = "采购合计";
    state.draft.measures.push(
      { ...total, id: "mean", label: "平均金额", fn: "avg" },
      { ...total, id: "lines", label: "行数", fn: "count" },
      {
        ...total,
        id: "significant",
        label: "大额合计",
        filters: [{ op: "gt", field: amount.id, value: "100" }],
      },
      {
        ...total,
        id: "ratio",
        label: "大额占比",
        fn: "ratio",
        numerator: { op: "gt", field: amount.id, value: "100" },
      },
    );
    const changed = await call("save", { revision: state.revision, draft: state.draft });
    await publish(changed.revision);
    const versions = await call("get");
    assert.equal(versions.model.active, 2);
    const groups = await call("query-ask", { question: "按行号统计采购合计" });
    assert.equal(groups.engine, "postgres");
    assert.deepEqual(groups.groups.map((g) => [g.key, g.value]).sort(), [
      ["1", 120],
      ["2", 80],
    ]);
    assert.equal(
      (await call("query-ask", { question: "按不存在字段统计采购合计" })).status,
      "clarify",
    );
    assert.equal((await call("query-ask", { question: "更新采购合计" })).status, "unanswerable");
    const checks = {};
    for (const [name, expected] of [
      ["采购合计", 200],
      ["平均金额", 100],
      ["行数", 2],
      ["大额合计", 120],
      ["大额占比", 0.5],
    ]) {
      const result = await call("query-ask", { question: name });
      const control = await call("metric-preview", {
        revision: versions.model.revision,
        draft: versions.model.draft,
        intent: { metric: result.plan.metric },
      });
      assert.equal(result.engine, "postgres");
      assert.equal(result.value, expected);
      assert.equal(control.value, result.value);
      checks[name] = result.value;
    }
    const literal = await call("query-ask", {
      intent: { metric: total.id, filters: [{ field: keys[0].id, value: "PO-'1" }] },
    });
    assert.equal(literal.value, null);
    assert.equal(literal.engine, "postgres");
    pass("PostgreSQL 参数化筛选、别名、分组和本体计算逐项对照", {
      checks,
      groups: groups.groups.length,
    });
    assert.equal(versions.history.length, 2);
    assert.ok(versions.history.every((v) => v.reviewer && v.cr));
    const atVersion = async (version) => (await call("ai-history", { version }))[0];
    const older = await atVersion(1),
      newer = await atVersion(2);
    assert.equal(older.run, proposal.run);
    assert.ok(!older.ai.feedback.some((f) => f.current === "按订单号和行号核对采购明细"));
    assert.ok(newer.ai.feedback.some((f) => f.current === "按订单号和行号核对采购明细"));
    await page.goto(origin + "/ontology?open=" + purchase.namespace);
    await button("审阅与版本").click();
    const section = page.getByText("v2 发布时的建模依据", { exact: true });
    await section.click();
    const versionPanel = section.locator("..");
    await versionPanel.getByText("已人工确认", { exact: false }).first().waitFor();
    await versionPanel
      .getByText(/采纳后修改/)
      .first()
      .click();
    await versionPanel
      .getByText(/按订单号和行号核对采购明细/)
      .first()
      .waitFor();
    await snap("14-purchase");
    await button("指标与问答").click();
    const spoken = "采购明细一共花了多少钱？";
    const aiBox = page.getByLabel(/使用本机 AI 理解本次问题/);
    await page.getByLabel("业务问题").fill(spoken);
    assert.equal(await aiBox.isChecked(), false);
    await aiBox.check();
    const interpreted = await click("query-plan", button("生成计划"));
    assert.equal(interpreted.status, "planned", JSON.stringify(interpreted));
    assert.equal(interpreted.modelCalls, 1);
    assert.equal(interpreted.parser, model);
    assert.equal(interpreted.plan.metric, total.id);
    assert.equal(interpreted.engine, "postgres");
    await page.getByText(/问题解析 · Ollama/).waitFor();
    await snap("15-language");
    const actual = await click("query-execute", button("执行计划"));
    assert.equal(actual.value, 200);
    assert.equal(actual.modelCalls, 1);
    assert.equal(actual.parser, model);
    await page.getByLabel("基于此结果追问").fill("按行号分组");
    const nextPlan = await click("query-plan", button("生成追问计划"));
    assert.equal(nextPlan.parent, actual.trace);
    assert.equal(nextPlan.plan.group, keys[1].id);
    assert.equal(nextPlan.plan.metric, total.id);
    assert.equal(nextPlan.modelCalls, 0);
    const grouped = await click("query-execute", button("执行计划"));
    assert.equal(grouped.groups.length, 2);
    await page.getByLabel("基于此结果追问").fill("只看行号等于2");
    const filtered = await click("query-plan", button("生成追问计划"));
    assert.equal(filtered.parent, grouped.trace);
    assert.equal(filtered.plan.group, keys[1].id);
    const second = await click("query-execute", button("执行计划"));
    assert.equal(second.value, 80);
    await page
      .getByText(/核对记录 · 采购明细/)
      .first()
      .click();
    await page.getByText("金额 · 80", { exact: true }).waitFor();
    await snap("18-record");
    pass("M13 Edge 追问到业务记录原值和版本核对");
    await page.getByText(/执行回执 · v2/).click();
    await snap("16-follow");
    pass("Edge 连续追问分组和筛选复用已验签的范围", {
      sum: actual.value,
      groups: grouped.groups.length,
      filtered: second.value,
    });
    await page.getByLabel("业务问题").fill("采购合计和平均金额");
    assert.equal(await aiBox.isChecked(), false);
    await aiBox.check();
    const ambiguous = await click("query-plan", button("生成计划"));
    assert.equal(ambiguous.status, "clarify");
    assert.equal(ambiguous.modelCalls, 0);
    const writeAttempt = await call("query-plan", { question: "修改采购总额", assist: true });
    assert.equal(writeAttempt.status, "unanswerable");
    assert.equal(writeAttempt.modelCalls, 0);
    await call("query-ask", { question: spoken, assist: true }, /工作台查询计划/);
    const dbAI = postgres(pg.href, { max: 1 });
    try {
      const [entry] = await dbAI`select stats,plan from ont_query_runs where id=${actual.trace}`;
      assert.equal(entry.stats.modelCalls, 1);
      assert.equal(entry.stats.parser, model);
      assert.ok(!JSON.stringify(entry).includes(spoken));
    } finally {
      await dbAI.end();
    }
    pass("Edge 授权词表和本机 Ollama 解析、独立执行、跨指标澄清与拒绝写入", {
      question: spoken,
      parser: actual.parser,
      modelCalls: actual.modelCalls,
      engine: actual.engine,
      value: actual.value,
    });
    assert.deepEqual(errors, []);
    pass("采购明细复合键、跨文档冲突、无修订号更新、重复行拒绝、聚合和 Edge 新旧版本对照", {
      keys: keys.map((p) => p.label),
      documents: documents.length,
      metric: total.label,
      value: sum.value,
      engine: sum.engine,
      versions: [1, 2],
    });
    const dual = await call("create", { name: "联合采购 " + randomUUID().slice(0, 8) });
    id = dual.id;
    const primary = await add("采购库", { kind: "auto", profile: "qaauto", database: "qa" });
    const extra = await add("供方库", { kind: "auto", profile: "qaauto", database: "vendors" });
    const firstDoc = await add("采购规范", { kind: "weknora", profile: "contract", kb: "fixture" });
    const secondDoc = await add("供方规范", { kind: "weknora", profile: "contract", kb: "supply" });
    const refs = [];
    for (const [source, document, chunk] of [
      [firstDoc, "qa-1", "part-qa-1"],
      [secondDoc, "supplydoc", "supplyblock"],
    ]) {
      const e = { source, document, chunk, start: 0 };
      const v = await call("ai-context", { evidence: e });
      refs.push({ ...e, fingerprint: v.fingerprint });
    }
    const inputDual = {
      source: primary,
      extraCatalogs: [extra],
      inference: "sim",
      documents: refs,
      revision: 1,
      consent: true,
      goal: "联合采购明细与供应商，统计采购总额",
    };
    await call("ai-preview", inputDual, /接收方/);
    inputDual.receiver = (await call("sources")).inference.find((p) => p.id === "sim").receiver;
    const combined = await call("ai-preview", inputDual);
    assert.equal(combined.report.ai.provider, "OpenAI-compatible");
    assert.equal(combined.report.model.concepts.length, 2);
    const selection = {
      run: combined.run,
      revision: 1,
      selected: combined.changes.filter((c) => c.state === "add").map((c) => c.path),
    };
    extraRevision = 2;
    await call("import-apply", selection, /附加目录已更新/);
    extraRevision = 1;
    await call("import-apply", selection);
    const revision2 = (await call("get")).model;
    revision2.draft.concepts[0].description = "人工复核的粒度";
    const fixed = await call("save", { revision: revision2.revision, draft: revision2.draft });
    const reused = await call("ai-preview", {
      ...inputDual,
      revision: fixed.revision,
      useCorrections: true,
    });
    assert.equal(reused.report.model.concepts[0].description, "人工复核的粒度");
    assert.equal(dualCalls, 2);
    pass("M14/M15 两个模拟目录和两个模拟知识库、附加目录复查与反馈复用", {
      provider: combined.report.ai.provider,
      execution: "loopback fixture",
      calls: dualCalls,
    });
    const fixture = await call("create", {
      name: "月度采购 " + randomUUID().slice(0, 8),
      draft: {
        concepts: [
          {
            id: "partner",
            label: "供应商",
            props: [{ id: "ref", label: "供方代码", kind: "text", key: true, required: true }],
          },
          {
            id: "bill",
            label: "采购明细",
            props: [
              ["code", "单号", "text"],
              ["amt", "金额", "number"],
              ["booked", "日期", "date"],
              ["vendor", "供方", "text"],
            ].map(([id, label, kind]) => ({ id, label, kind, key: id === "code", required: true })),
          },
        ],
        relations: [
          {
            id: "supply",
            label: "采购自",
            inverse: "供货",
            from: "bill",
            to: "partner",
            min: 0,
            many: false,
          },
        ],
        measures: [
          { id: "sum", label: "采购总额", fn: "sum" },
          { id: "mean", label: "平均金额", fn: "avg" },
        ].map((x) => ({ ...x, concept: "bill", field: "amt", unit: "元", timeField: "booked" })),
      },
    });
    id = fixture.id;
    const prepared = await call("provision", { revision: 1 });
    await publish(prepared.revision);
    const partners = {};
    for (const v of ["A", "B"])
      partners[v] = (
        await call("write", { version: 1, concept: "partner", values: { ref: "V" + v } })
      ).id;
    let i = 0;
    for (const [date, amt, vendor] of [
      ["2024-01", 100, "A"],
      ["2024-12", 200, "A"],
      ["2025-01", 150, "A"],
      ["2025-01", 100, "B"],
      ["2025-03", 300, "A"],
      ["2025-03", 50, "B"],
    ])
      await call("write", {
        version: 1,
        concept: "bill",
        values: { code: "O" + ++i, amt, vendor, booked: date + "-01", supply: partners[vendor] },
      });
    const docSource = await call("doc-create", { name: "核对单据", data: "O5 采购自 VA。" });
    const proofSource = await add("采购凭证", { kind: "doc", doc: docSource.doc });
    const extraction = await call("extract-run", {
      source: proofSource,
      template: { predicates: ["supply"] },
      version: 1,
      key: randomUUID(),
    });
    for (let i = 0; i < 8; i++) {
      const result = await call("job-step", { job: extraction.id });
      if (result.state === "done") break;
      assert.equal(result.state, "queued");
    }
    const proofItem = (await call("candidates")).items.find(
      (x) => x.claim.predicate === "supply" && x.status === "pending",
    );
    assert.ok(proofItem, "missing order evidence");
    const review = await call("candidate-decide", {
      candidate: proofItem.id,
      verdict: "accept",
      reason: "已核实供方和订单",
    });
    await call("candidate-approve", { candidate: proofItem.id, cr: review.cr });
    await page.goto(origin + "/ontology?open=" + fixture.namespace + "&questions=1");
    await page.getByLabel("核验文档证据").check();
    await page.getByLabel("业务问题").fill("2025年1月至2025年3月按供方统计采购总额和平均金额趋势");
    const reportPlan = await click("query-plan", button("生成计划"));
    assert.equal(reportPlan.plan.analysis.metrics.length, 2);
    const resultAnalysis = await click("query-execute", button("执行计划"));
    const [sumSeries, meanSeries] = resultAnalysis.analysis.series;
    assert.equal(sumSeries.total, 600);
    assert.equal(meanSeries.total, 150);
    assert.equal(sumSeries.points[0].mom, 0.25);
    assert.equal(sumSeries.points[0].yoy, 1.5);
    assert.equal(sumSeries.points[1].value, null);
    assert.equal(sumSeries.ranking[0].key, "A");
    await page.getByLabel("趋势分析报告").waitFor();
    await snap("21-trends");
    const download = page.waitForEvent("download");
    await button("下载分析报告").click();
    await (await download).saveAs(out + "analysis.txt");
    assert.match(readFileSync(out + "analysis.txt", "utf8"), /150.0%/);
    await click("query-plan", button("2025-03 · 350元"));
    const march = await click("query-execute", button("执行计划"));
    assert.equal(march.value, 350);
    assert.equal(march.count, 2);
    assert.equal(march.paths.length, 2);
    assert.equal(march.citations.length, 1);
    await page.getByText("核对记录 · 采购明细 O5", { exact: true }).first().click();
    await page.getByText("金额 · 300", { exact: true }).first().waitFor();
    await page.getByText("核对记录 · 供应商 VA", { exact: true }).first().click();
    await page.getByText("供方代码 · VA", { exact: true }).first().waitFor();
    await button(/· 回查原文/)
      .first()
      .click();
    await page.locator("blockquote").filter({ hasText: "O5 采购自 VA" }).waitFor();
    await snap("22-drill");
    pass("M16 月度下钻到订单、供方和审批后的采购凭证", {
      paths: march.paths.length,
      citations: march.citations.length,
    });
    await page.getByLabel("基于此结果追问").fill("只看供方等于A");
    await click("query-plan", button("生成追问计划"));
    assert.equal((await click("query-execute", button("执行计划"))).value, 300);
    await page.getByLabel("追问起点").selectOption({ index: 2 });
    await page.getByLabel("基于此结果追问").fill("1月呢");
    await click("query-plan", button("生成追问计划"));
    assert.equal((await click("query-execute", button("执行计划"))).analysis.series[0].total, 250);
    pass("M16 Edge 多指标区间、同比环比、排名、报告、下钻与历史分支", {
      sum: 600,
      mean: 150,
      march: 350,
      branch: 250,
    });
    await page.getByLabel("核验文档证据").uncheck();
    await page.getByText("高级分析与关系路径", { exact: true }).click();
    await page.getByLabel("分析方式").selectOption("period");
    await page.getByLabel("起始月份").fill("2025-01");
    await page.getByLabel("结束月份").fill("2025-03");
    await page.getByLabel("排名维度").selectOption("vendor");
    await page.getByLabel("条件组合").selectOption("any");
    await button("增加条件").click();
    await page.getByLabel("分析属性").first().selectOption("vendor");
    await page.getByLabel("分析等值").first().fill("A");
    await button("增加条件").click();
    await page.getByLabel("分析属性").last().selectOption("code");
    await page.getByLabel("分析等值").last().fill("O6");
    await click("query-plan", button("生成计划"));
    const orResult = await click("query-execute", button("执行计划"));
    assert.equal(orResult.analysis.series[0].total, 500);
    await click("query-plan", button("2 · B · 50元"));
    const drillB = await click("query-execute", button("执行计划"));
    assert.equal(drillB.analysis.series[0].total, 50);
    assert.equal(drillB.count, 1);
    pass("M16 Edge 任一条件筛选保留原范围并按排名下钻", { period: 500, group: 50 });
    assert.deepEqual(errors, []);
  }
  if (!trial) {
    const cases = [
      {
        name: "库存",
        object: "库存明细",
        metric: "可用库存",
        field: "可用数量",
        values: [35, 15],
        expected: 50,
        fn: "sum",
      },
      {
        name: "维保",
        object: "维保工单",
        metric: "平均维修工时",
        field: "工时",
        values: [2, 4],
        expected: 3,
        fn: "avg",
      },
    ];
    for (const scenario of cases) {
      const start = Date.now();
      const { name, object, metric, field, values, expected, fn } = scenario;
      const title = name + "验收 " + randomUUID().slice(0, 8);
      const item = await call("create", {
        name: title,
        draft: {
          concepts: [
            {
              id: "entry",
              label: object,
              props: [
                { id: "code", label: "编号", kind: "text", key: true, required: true },
                { id: "quantity", label: field, kind: "number", key: false, required: true },
              ],
            },
          ],
          relations: [],
          measures: [
            {
              id: "value",
              label: metric,
              concept: "entry",
              field: "quantity",
              fn,
              unit: fn === "avg" ? "小时" : "件",
            },
          ],
        },
      });
      id = item.id;
      await page.goto(origin + "/ontology?open=" + item.namespace);
      await page.locator(".on-workflow summary").click();
      await button(/核实数据映射/).click();
      await click("provision", button("生成表与关系"));
      await page.getByText(/已回读 Base/).waitFor();
      assert.deepEqual((await click("check", button("检查数据"))).issues, []);
      await button("审阅与版本").click();
      await click("submit", button("提交审阅"));
      await click("publish", button("确认并发布"));
      await page.getByText("v1 已发布", { exact: true }).first().waitFor();
      const publishedAt = Date.now();
      for (const [i, quantity] of values.entries())
        await call("write", { concept: "entry", version: 1, values: { code: "R" + i, quantity } });
      await page.goto(origin + "/ontology");
      await page.getByPlaceholder("搜索本体").fill(title);
      await button("进入问答").click();
      await page.getByLabel("业务问题").fill(metric);
      const mobile = name === "库存";
      if (mobile) await page.setViewportSize({ width: 390, height: 844 });
      const plan = await click("query-plan", button("生成计划"));
      assert.equal(plan.plan.metric, "value");
      const result = await click("query-execute", button("执行计划"));
      assert.equal(result.value, expected);
      assert.equal(result.count, 2);
      await page
        .getByText(/核对记录 ·/)
        .first()
        .click();
      await page
        .getByText(new RegExp(field + " · "))
        .first()
        .waitFor();
      if (mobile)
        assert.ok(
          await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
          "inventory mobile overflow",
        );
      await snap(mobile ? "19-inventory" : "20-maintenance");
      await page.setViewportSize({ width: 1460, height: 945 });
      const before = await call("get");
      const edited = structuredClone(before.model.draft);
      edited.concepts[0].description = "修订后的说明";
      const updated = await call("save", { revision: before.model.revision, draft: edited });
      const pending = await call("submit", { revision: updated.revision });
      await call("publish", { revision: updated.revision, cr: pending.cr });
      await page.reload();
      await page.getByLabel("业务问题").waitFor();
      await button("审阅与版本").click();
      const restore = page
        .locator(".on-version")
        .filter({ hasText: /v1\s/ })
        .getByRole("button", { name: "恢复为草稿" });
      await click("restore", restore);
      const restored = await call("get");
      assert.equal(restored.model.active, 2);
      assert.equal(restored.model.restoredFrom, 1);
      assert.equal(
        restored.model.draft.concepts[0].description,
        before.model.draft.concepts[0].description,
      );
      assert.equal((await call("query-ask", { question: metric })).value, expected);
      pass("M13 " + name + "建表、校验、发布、业务查询、记录明细和版本恢复", {
        metric,
        value: expected,
        mobile,
        publicationMs: publishedAt - start,
        queryAndRestoreMs: Date.now() - publishedAt,
      });
    }
    assert.deepEqual(errors, []);
  }
  report.finished = new Date();
  pass("completed");
} catch (e) {
  if (page && !page.isClosed()) await snap("diagnostic").catch(() => {});
  throw e;
} finally {
  await browser?.close();
  if (app?.exitCode === null) app.kill();
  synthetic.close();
}
