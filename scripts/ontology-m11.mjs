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
let version = 1,
  invalid = "",
  catalogVersion = 1,
  autoReads = 0;
const calls = [];
let removed = false,
  drift = false;
const synthetic = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const route = url.pathname;
  const send = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  if (req.headers["x-api-key"] !== token) return send(403, {});
  calls.push(route);
  const ok = (data, total) => send(200, { success: true, data, total });
  if (route === "/api/datasources/dbs") return ok([{ id: "qa", name: "QA" }]);
  if (route === "/api/semantic-compilation/status")
    return send(200, { running: false, calculated: true });
  if (route === "/api/model/export") {
    let input = "";
    for await (const chunk of req) input += chunk;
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
                tables: [table("mat", "物料", "物料编号"), table("issue", "质量问题", "问题编号")],
              },
            ],
          },
        ],
      },
      semantic_layer: { terms: [] },
    });
  }
  if (!route.startsWith("/api/v1/")) return send(404, {});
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
    content: version === 1 || id !== "qa-1" ? text : changedText || text + "更新。",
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
  ONTOLOGY_SOURCE_M11WK: wkToken,
  ONTOLOGY_CONNECTIONS: JSON.stringify([
    {
      kind: "auto",
      id: "qaauto",
      endpoint,
      credentialRef: "ONTOLOGY_SOURCE_M11AUTO",
      scopes: ["qa"],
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
      scopes: ["fixture"],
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
  page.on("dialog", (d) => d.accept());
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
  await page.getByLabel(/确认将需求/).check();
  await snap("03-context");
  const preview = await click("ai-preview", button("生成 AI 建模建议"));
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
  const { revision } = await call("provision", { revision: saved.revision });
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
  await click("submit", button("提交审阅"));
  await button("确认并发布").waitFor();
  assert.equal((await call("get")).model.active, 0);
  await click("publish", button("确认并发布"));
  await page.getByText("v1 已发布", { exact: true }).first().waitFor();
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
  assert.equal(plan.plan.evidence, true);
  assert.ok(plan.plan.root);
  assert.equal(plan.engine, "model");
  await page.getByText("查看结构化查询计划").click();
  await snap("05-plan");
  const result = await click("query-execute", button("执行计划"));
  assert.equal(result.planHash, plan.planHash);
  assert.equal(result.citations.length, 1);
  assert.equal(result.citations[0].document, docId);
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
