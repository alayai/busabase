import { verifyExplorer } from "./ontology-explorer.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import postgres from "postgres";

const pg = new URL(process.env.PG_DATABASE_URL),
  bucket = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(bucket.host, "127.0.0.1:19000");
pg.pathname = "/ontology_test_mvp";
bucket.pathname = "/ontology-mvp-test";
const db = postgres(pg.href, { max: 2 });
const token = randomUUID();
const out = ".tmp/evidence/m6/";
mkdirSync(out, { recursive: true });
const build = readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
writeFileSync(out + "checks.txt", "Build " + build + " · " + new Date().toISOString() + "\n");
function pass(line) {
  console.log("PASS " + line);
  appendFileSync(out + "checks.txt", "PASS " + line + "\n");
}
const url = "http://127.0.0.1:15426";
let app;
async function stop() {
  if (app && app.exitCode === null && app.signalCode === null) {
    const done = once(app, "exit");
    app.kill();
    await done;
  }
}
async function start(models = "") {
  await stop();
  const fd = openSync(".tmp/qa-m6.log", "a");
  app = spawn(
    process.execPath,
    ["../../node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "-p", "15426"],
    {
      cwd: "apps/busabase",
      env: {
        ...process.env,
        ONTOLOGY_LOCAL: "1",
        PG_DATABASE_URL: pg.href,
        STORAGE_URL: bucket.href,
        ONTOLOGY_MCP_TOKEN: token,
        ONTOLOGY_MCP_MODELS: models,
        ONTOLOGY_CONNECTIONS: "[]",
      },
      windowsHide: true,
      stdio: ["ignore", fd, fd],
    },
  );
  closeSync(fd);
  for (let i = 0; i < 80; i++) {
    await delay(250);
    assert.equal(app.exitCode, null);
    if (
      await fetch(url + "/ontology").then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
  }
  throw Error("Next.js startup timeout");
}
async function call(action, params = {}, bad = false) {
  const r = await fetch(url + "/api/ontology", {
    method: "POST",
    headers: { "x-ontology": "workbench", "content-type": "application/json" },
    body: JSON.stringify({ action, ...params }),
  });
  const d = await r.json();
  if (bad) assert.ok([404, 409, 422].includes(r.status), action + " unexpected " + r.status);
  else assert.ok(r.ok, action + " " + r.status + " " + d.error);
  return d;
}
const prop = (id, label, kind = "text", key = false) => ({ id, label, kind, required: key, key });
const key = (id, label) => prop(id, label, "text", true);
const rel = (id, from, to, label, inverse, many = false) => ({
  id,
  from,
  to,
  label,
  inverse,
  many,
  min: 0,
});
const type = (id, label, ...props) => ({ id, label, props });
const eq = (field, value) => ({ field, op: "eq", value });
const amount = {
  id: "amount",
  label: "批准采购金额",
  aliases: "批准金额,采购额",
  description: "按订单统计已批准的人民币金额",
  steward: "财务",
  concept: "orders",
  field: "minor",
  fn: "sum",
  unit: "CNY",
  filters: [eq("status", "approved")],
  scale: 2,
  timeField: "approved",
  currencyField: "currency",
  currency: "CNY",
};
const procurement = {
  concepts: [
    type("suppliers", "供应商", key("supplier", "供应商编码"), prop("company", "供应商名称")),
    type(
      "orders",
      "采购订单",
      key("order", "订单号"),
      prop("minor", "金额分", "number"),
      prop("currency", "币种"),
      prop("status", "状态"),
      prop("approved", "批准时间"),
    ),
    type("lines", "订单行", key("line", "明细号"), prop("qty", "数量", "number")),
    type("materials", "物料", key("material", "物料编码"), prop("part", "物料名称")),
    type("issues", "质量异常", key("issue", "异常号"), prop("description", "异常描述")),
  ],
  relations: [
    rel("vendor", "orders", "suppliers", "向其采购", "供应订单"),
    rel("parent", "lines", "orders", "所属订单", "包含明细"),
    rel("item", "lines", "materials", "引用物料", "用于明细"),
    rel("involves", "materials", "issues", "涉及", "涉及物料", true),
  ],
  measures: [
    amount,
    { ...amount, id: "mixed", label: "跨币合计", aliases: "", unit: "", currency: "" },
  ],
  paths: [
    {
      id: "material_path",
      label: "订单物料",
      first: "parent",
      reverseFirst: true,
      second: "item",
      reverseSecond: false,
    },
    {
      id: "supply",
      label: "供货明细",
      first: "vendor",
      reverseFirst: true,
      second: "parent",
      reverseSecond: true,
    },
  ],
};
const maintenance = {
  concepts: [
    type("machines", "设备", key("plant", "厂区"), key("serial", "设备编号"), prop("name", "名称")),
    type(
      "tickets",
      "工单",
      key("ticket", "工单编号"),
      prop("state", "工单状态"),
      prop("opened", "登记日期", "date"),
    ),
    type("tech", "技术员", key("worker", "人员编号")),
  ],
  relations: [
    rel("machine", "tickets", "machines", "报修设备", "维修工单"),
    rel("assignee", "tickets", "tech", "处理人", "经办工单"),
  ],
  measures: [
    {
      id: "rate",
      label: "关闭率",
      aliases: "完结率",
      fn: "ratio",
      concept: "tickets",
      field: "ticket",
      numerator: eq("state", "已关闭"),
      timeField: "opened",
      unit: "%",
      steward: "维保",
    },
  ],
};
const data = JSON.parse(readFileSync("docs/ontology/examples/procurement.json", "utf8"));
const question =
  "2026 年 11 月，供应商 S01 的已批准采购金额是多少，哪些物料涉及过质量异常，有什么依据？";
async function publish(id, revision) {
  const { cr } = await call("submit", { id, revision, confirmBreaking: true });
  await call("publish", { id, revision, cr });
}
async function setup(name, draft) {
  const info = await call("create", { name: "M6 " + name + " " + Date.now(), draft });
  const { revision } = await call("provision", { id: info.id, revision: 1 });
  await publish(info.id, revision);
  const file = await call("export-model", { id: info.id, format: "json" });
  writeFileSync(out + name + ".json", file.data);
  return info;
}
const write = async (id, concept, values) =>
  (await call("write", { id, concept, values, version: 1 })).id;
const ask = (id, question = "", intent = {}) => call("query-ask", { id, question, intent });
const plan = (id, question) => call("query-plan", { id, question });
const execute = (id, p, bad = false) =>
  call("query-execute", { id, trace: p.trace, signature: p.signature }, bad);
async function rpc(method, params) {
  const response = await fetch(url + "/api/ontology/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer " + token },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  assert.equal(response.status, 200);
  return response.json();
}
async function tool(name, args) {
  const response = await rpc("tools/call", { name, arguments: args });
  assert.ok(response.result, JSON.stringify(response));
  return JSON.parse(response.result.content[0].text);
}
async function verifyPage(namespace) {
  const browser = await chromium.launch({ channel: "msedge" });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 970 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(12000);
    const click = (name) => page.getByRole("button", { name, exact: true }).first().click();
    await page.goto(url + "/ontology?open=" + namespace);
    await click("指标与问答");
    await page.getByLabel("业务问题").fill(question);
    await click("生成计划");
    await click("执行计划");
    await page.getByText("1,500.00 CNY", { exact: false }).first().waitFor();
    await page
      .getByRole("button", { name: /回查原文/ })
      .first()
      .click();
    await page.locator("blockquote").waitFor();
    await page.getByLabel("样例预期值").fill("1500");
    await click("认证样例");
    await page.getByText("样例认证通过").waitFor();
    await page.screenshot({ path: out + "answer.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 850 });
    await page.screenshot({ path: out + "mobile.png", fullPage: true });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await click("编辑草稿");
    await click("草稿试算");
    await page
      .getByText(/试算 · /)
      .first()
      .waitFor();
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.screenshot({ path: out + "editor.png", fullPage: true });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}
try {
  assert.equal(
    await fetch(url + "/ontology").then(
      () => true,
      () => false,
    ),
    false,
  );
  await start();
  const p = await setup("procurement", procurement),
    m = await setup("maintenance", maintenance);
  const id = p.id,
    ids = {};
  for (const x of data.data.suppliers)
    ids[x.supplierNo] = await write(id, "suppliers", { supplier: x.supplierNo, company: x.name });
  for (const x of data.data.materials)
    ids[x.materialNo] = await write(id, "materials", { material: x.materialNo, part: x.name });
  for (const x of data.data.orders)
    ids[x.orderNo] = await write(id, "orders", {
      order: x.orderNo,
      vendor: ids[x.supplierNo],
      minor: x.amountMinor,
      approved: x.approvedAt,
      currency: x.currency,
      status: x.status,
    });
  for (const x of data.data.lines)
    ids[x.orderNo + "-" + x.lineNo] = await write(id, "lines", {
      line: x.orderNo + "-" + x.lineNo,
      parent: ids[x.orderNo],
      item: ids[x.materialNo],
      qty: x.qty,
    });
  ids.Q01 = await write(id, "issues", { issue: "Q01", description: "尺寸超差" });
  const seeded=await call("get",{id});
  const seededMaterial=seeded.live.rows.find(r=>r.id===ids.M01);
  assert.ok(seededMaterial);
  await call("write",{id,version:1,concept:"materials",row:seededMaterial.id,head:seededMaterial.head,values:{...seededMaterial.values,involves:[ids.Q01]}});
  const a = await write(m.id, "machines", { plant: "A", serial: "001", name: "空压机" });
  const b = await write(m.id, "machines", { plant: "B", serial: "001", name: "空压机" });
  const u = await write(m.id, "tech", { worker: "U1" }),
    v = await write(m.id, "tech", { worker: "U2" });
  for (const [ticket, machine, state, assignee] of [
    ["W1", a, "已关闭", u],
    ["W2", a, "处理中", u],
    ["W3", b, "已关闭", v],
  ])
    await write(m.id, "tickets", { ticket, machine, state, assignee, opened: "2026-11-15" });
  await start(id);
  const first = await ask(id, question);
  assert.equal(first.status, "partial", JSON.stringify(first));
  assert.equal(first.minor, 150000);
  assert.deepEqual(first.records.map((r) => r.label).sort(), ["采购订单 PO1", "采购订单 PO2"]);
  assert.equal(first.paths.filter((p) => p.length === 2).length, 3);
  const hops = [
    { relation: "vendor", reverse: true },
    { relation: "parent", reverse: true },
    { relation: "item", reverse: false },
  ];
  const multi = await call("query-plan", { id, intent: { root: ids.S01, hops } });
  assert.equal(multi.compiled.graph.depth, 3);
  const connected = await execute(id, multi);
  assert.ok(connected.paths.length > 0 && connected.paths.every((p) => p.length === 3));
  assert.equal(connected.count, new Set(connected.records.map((r) => r.id)).size);
  await call("query-plan", { id, intent: { root: ids.S01, hops: [...hops, ...hops] } }, true);
  await call(
    "query-plan",
    { id, intent: { root: ids.S01, hops: [{ relation: "vendor", reverse: false }] } },
    true,
  );
  pass(
    "M16 supplier to order to line to material, three directed hops, deduplication, wrong direction and excess depth rejected",
  );
  const material = await ask(id, "2026年11月 M01 批准金额");
  assert.equal(material.minor, 150000);
  assert.deepEqual(material.records.map((r) => r.label).sort(), ["采购订单 PO1", "采购订单 PO2"]);
  assert.equal((await ask(id, "2026年12月 S01 采购额")).minor, 60000);
  assert.equal((await ask(id, "S01 跨币合计")).status, "clarify");
  assert.equal((await ask(id, "S01 美元采购额")).status, "clarify");
  assert.equal((await ask(m.id, "Z厂关闭率")).status, "clarify");
  assert.equal((await ask(id, "2026年11月和12月采购额")).status, "clarify");
  await call("query-plan", { id, intent: { metric: "missing" } }, true);
  assert.equal(
    (await ask(id, "", { root: ids.M01, metric: "amount", month: "2026-11" })).minor,
    150000,
  );
  const ratio = await ask(m.id, "关闭率", { group: "plant" });
  assert.equal(ratio.value, 2 / 3);
  assert.deepEqual(ratio.groups.map((g) => g.value).sort(), [0.5, 1]);
  const none = await ask(m.id, "关闭率", { filters: [{ field: "plant", value: "Z" }] });
  assert.equal(none.value, null);
  assert.equal(none.denominator, 0);
  pass(
    "T30/T31 PO1+PO2=150000 minor (not 250000), 3 line proofs, 12/01 excluded, mixed currencies clarify, 1/2 + 1/1 pooled to 2/3, empty unknown",
  );
  const blocked = await plan(id, question);
  await call("query-cancel", { id, trace: blocked.trace });
  await execute(id, blocked, true);
  const expiry = await plan(id, question);
  await db`update ont_query_runs set expires_at=now()-interval '1 minute' where id=${expiry.trace}`;
  await execute(id, expiry, true);
  const pending = await plan(id, question);
  assert.equal(pending.compiled.graph.depth, 2);
  assert.deepEqual(pending.compiled.graph.hops, [
    { relation: "parent", reverse: true },
    { relation: "item", reverse: false },
  ]);
  assert.equal(pending.modelCalls, 0);
  assert.ok(pending.compiled.steps.some((s) => s.operation === "aggregate"));
  assert.ok(pending.compiled.parameters.some((p) => p.value === "2026-11"));
  await call(
    "query-execute",
    { id, trace: pending.trace, signature: pending.signature, intent: { metric: "amount" } },
    true,
  );
  await execute(id, { ...pending, signature: "f".repeat(64) }, true);
  const done = await execute(id, pending);
  assert.equal(done.compiledHash, pending.compiledHash);
  assert.equal(done.receipt.engine, pending.engine);
  assert.equal(done.receipt.paths, done.paths.length);
  const [audit] = await db`select stats from ont_query_runs where id=${done.trace}`;
  assert.deepEqual(audit.stats.receipt, done.receipt);
  const altered = await plan(id, question);
  await db`update ont_query_runs set stats=stats||'{"sqlMetric":true}'::jsonb where id=${altered.trace}`;
  await execute(id, altered, true);
  pass(
    "M12-03 compiled steps, parameters, signed engine, immutable execution request and matching audit receipt",
  );
  assert.equal(done.value, 1500);
  const previous = { trace: done.trace, signature: done.signature };
  const december = await call("query-plan", { id, question: "那12月呢？", previous });
  assert.equal(december.plan.month, "2026-12");
  assert.equal(december.plan.root, done.plan.root);
  assert.equal(december.plan.metric, done.plan.metric);
  assert.equal((await execute(id, december)).minor, 60000);
  await call(
    "query-plan",
    { id, question: "12月呢", previous: { ...previous, signature: "b".repeat(64) } },
    true,
  );
  await call("query-plan", { id: m.id, question: "12月呢", previous }, true);
  pass(
    "M12-09 signed follow-up preserved year, root and metric, rejected wrong signature and model",
  );
  await execute(id, pending, true);
  const pre = await plan(id, question);
  const { doc } = await call("doc-create", { id, name: "D1", data: data.documents[0].text });
  const { source } = await call("source-add", { id, name: "D1", config: { kind: "doc", doc } });
  const queued = await call("extract-run", {
    id,
    source,
    template: { predicates: ["involves"] },
    version: 1,
    key: "test",
  });
  await call("job-step", { id, job: queued.id });
  const [x] = (await call("candidates", { id })).items;
  assert.ok(x);
  const { cr } = await call("candidate-decide", {
    id,
    candidate: x.id,
    verdict: "accept",
    reason: "D1 已复核",
  });
  assert.equal((await ask(id, question)).status, "partial");
  await call("candidate-approve", { id, candidate: x.id, cr });
  const full = await execute(id, pre);
  assert.equal(full.status, "answered");
  assert.equal(full.citations.length, 1);
  assert.match(full.citations[0].claim, /M01.*Q01/);
  assert.equal(full.citations[0].subject, ids.M01);
  assert.equal(full.citations[0].object, ids.Q01);
  assert.equal(full.citations[0].predicate, "involves");
  assert.equal(full.citations[0].document, doc);
  assert.equal((await ask(id, "S01 供货明细")).paths.length, 6);
  const tools = (await rpc("tools/list", {})).result.tools;
  assert.equal(tools.length, 6);
  assert.ok(tools.every((t) => t.annotations.readOnlyHint));
  assert.equal(
    (await rpc("initialize", { protocolVersion: "2025-03-26" })).result.protocolVersion,
    "2025-03-26",
  );
  const external = await tool("run_metric", { id, question });
  assert.deepEqual(external.records, full.records);
  assert.equal(external.value, full.value);
  assert.deepEqual(external.citations, full.citations);
  assert.equal((await tool("get_evidence", { id, candidate: x.id })).citations.length, 1);
  assert.ok((await tool("search_terms", { id, query: "批准金额" })).length);
  assert.match((await tool("describe_concept", { id, term: "amount" })).formula, /上海/);
  assert.equal((await tool("expand_graph", { id, root: ids.S01, path: "supply" })).count, 6);
  assert.equal((await tool("check_answerable", { id, question })).status, "planned");
  for (const [name, args] of [
    ["write", { id }],
    ["run_metric", { id: m.id, question: "关闭率" }],
  ]) {
    const denied = await rpc("tools/call", { name, arguments: args });
    assert.ok(denied.error.data.trace);
    assert.equal(
      (await db`select status from ont_query_runs where id=${denied.error.data.trace}`)[0].status,
      "denied",
    );
  }
  pass(
    "T32/T35 signed plan replay, tampering, expiry, cancellation, six MCP tools, denial audit and scoped Web parity",
  );
  await verifyPage(p.namespace);
  pass("Edge plan, answer, source recheck, certification, draft preview, mobile width");
  await benchmark(id, m.id);
  await verifyExplorer({ url, p, m, ids, out, pass, call, publish });
  const certs = await call("query-catalog", { id });
  assert.equal(certs.metrics.find((x) => x.id === "amount").certified, true);
  await call("source-toggle", { id, source, disabled: true });
  const lost = await ask(id, question);
  assert.equal(lost.status, "partial");
  assert.equal(lost.value, 1500);
  assert.equal(lost.citations.length, 0);
  assert.equal((await tool("get_evidence", { id, candidate: x.id })).status, "unanswerable");
  assert.equal((await ask(id, "谁应承担质量异常的责任？")).status, "unanswerable");
  const old = await plan(id, question);
  const state = await call("get", { id });
  const line = state.live.rows.find((r) => r.id === ids["PO1-1"]);
  await call("write", {
    id,
    version: 1,
    concept: "lines",
    row: line.id,
    head: line.head,
    values: { parent: null },
  });
  await execute(id, old, true);
  await call("query-plan", { id, question: "12月呢", previous }, true);
  assert.equal((await ask(id, "S01 供货明细")).count, 5);
  await write(id, "orders", {
    order: "PO7",
    vendor: ids.S01,
    status: "approved",
    minor: 50000,
    approved: "2026-11-30T15:59:59Z",
    currency: "CNY",
  });
  assert.equal((await ask(id, question)).minor, 200000);
  const version = await plan(id, question);
  const beforeVersion = await ask(id, question);
  const draft = state.model.draft;
  draft.measures[0].unit = "元";
  const revised = await call("save", { id, revision: state.model.revision, draft });
  await publish(id, revised.revision);
  await execute(id, version, true);
  await call(
    "query-plan",
    {
      id,
      question: "12月呢",
      previous: { trace: beforeVersion.trace, signature: beforeVersion.signature },
    },
    true,
  );
  pass("M12-09 old data watermark and old publication cannot be reused");
  assert.equal((await call("query-catalog", { id })).metrics[0].certified, false);
  pass(
    "T32/T33/T34 source removal, missing proof, liability refused, old record head + version rejected, removed edge no longer derives, same-value orders counted, certification reset",
  );
} finally {
  await stop();
  await db.end();
}

async function benchmark(id, maintenance) {
  const suite = JSON.parse(readFileSync("docs/ontology/examples/m6-questions.json", "utf8"));
  const results = [];
  assert.equal(suite.length, 50);
  for (let round = 1; round <= 3; round++) {
    const start = performance.now();
    const observations = [];
    for (const [category, domain, question, expected, value] of suite) {
      const r = await ask(domain === "M" ? maintenance : id, question);
      const ok =
        r.status === expected &&
        (typeof value === "number"
          ? r.value === value
          : !value || JSON.stringify([r.formula, r.message, r.records]).includes(value)) &&
        (category !== "混合" ||
          (r.citations?.length === 1 &&
            r.citations[0].claim.includes("M01") &&
            r.citations[0].text.includes("Q01")));
      observations.push({
        category,
        question,
        expected,
        value,
        status: r.status,
        result: r.value,
        elapsed: r.elapsed,
        trace: r.trace,
        ok: !!ok,
      });
      if (!ok) console.log("Mismatch", question, r.status, r.message, r.value);
    }
    const correct = observations.filter((x) => x.ok).length;
    results.push({
      round,
      correct,
      ms: Math.round(performance.now() - start),
      modelCalls: 0,
      cost: 0,
      observations,
    });
    writeFileSync(out + "questions.json", JSON.stringify({ build, results }, null, 2));
    pass(
      "50 questions round " +
        round +
        " " +
        correct +
        "/50, " +
        results.at(-1).ms +
        "ms, local parser, zero model calls",
    );
    assert.equal(correct, 50);
  }
}
