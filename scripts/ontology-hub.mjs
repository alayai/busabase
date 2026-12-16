import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import postgres from "postgres";
import { parse, stringify } from "yaml";

const base = "http://127.0.0.1:15439";
const pg = new URL(process.env.PG_DATABASE_URL),
  s3 = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(s3.host, "127.0.0.1:19000");
pg.pathname = "/ontology_test_mvp";
s3.pathname = "/ontology-mvp-test";
const sidecar = process.env.BUSABASE_DESKTOP_DEV_SIDECAR === "1";
const build = readFileSync(
  "apps/busabase/" + (sidecar ? ".next-desktop" : ".next") + "/BUILD_ID",
  "utf8",
).trim();
if (!sidecar)
  assert.equal(
    readFileSync("apps/busabase/.next/standalone/apps/busabase/.next/BUILD_ID", "utf8").trim(),
    build,
  );
assert.equal(
  await fetch(base + "/ontology").then(
    () => true,
    () => false,
  ),
  false,
  "QA port busy",
);
const out = sidecar ? ".tmp/evidence/eight" : ".tmp/evidence/release";
mkdirSync(out, { recursive: true });
const fd = openSync(".tmp/qa-hub.log", "a");
const app = spawn(
  process.execPath,
  sidecar
    ? ["../../node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "-p", "15439"]
    : ["server.js"],
  {
    cwd: sidecar ? "apps/busabase" : "apps/busabase/.next/standalone/apps/busabase",
    windowsHide: true,
    env: {
      ...process.env,
      PORT: "15439",
      HOSTNAME: "127.0.0.1",
      PG_DATABASE_URL: pg.href,
      STORAGE_URL: s3.href,
      ONTOLOGY_CONNECTION_KEY: randomUUID(),
      ONTOLOGY_TEAM: "0",
      ONTOLOGY_LOCAL: "1",
      ONTOLOGY_READ_ONLY: "0",
      ONTOLOGY_CONNECTIONS: "[]",
    },
    stdio: ["ignore", fd, fd],
  },
);
closeSync(fd);
try {
  for (let n = 0; n < 60; n++) {
    await delay(250);
    assert.equal(app.exitCode, null);
    if (
      await fetch(base + "/ontology").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
  }
  const key = randomUUID(),
    wkKey = randomUUID();
  const yaml = parse(readFileSync("docs/ontology/examples/auto-native.yaml", "utf8"));
  yaml.data_layer.databases = yaml.data_layer.databases.slice(0, 1);
  const server = createServer(async (req, res) => {
    if (req.url.startsWith("/api/v1/")) {
      const path = req.url.split("?")[0];
      const bearer = req.headers.authorization;
      if (
        !["Bearer " + wkKey, "Bearer list-only", "Bearer empty", "Bearer renewed"].includes(bearer) ||
        (bearer === "Bearer list-only" && path.startsWith("/api/v1/chunks/")) ||
        req.headers["x-tenant-id"] !== "17"
      ) {
        res.writeHead(403).end();
        return;
      }
      const doc = {
        id: "sample",
        knowledge_base_id: "test",
        tenant_id: 17,
        parse_status: "completed",
        enable_status: "enabled",
      };
      const chunk = {
        id: "block",
        knowledge_id: "sample",
        knowledge_base_id: "test",
        tenant_id: 17,
        chunk_index: 0,
        is_enabled: true,
        content_revision: 1,
        content: "样例",
      };
      const ok = (data) =>
        res.end(
          JSON.stringify({
            success: true,
            data,
            total: Array.isArray(data) ? data.length : undefined,
          }),
        );
      if (path === "/api/v1/knowledge-bases/empty") return ok({id:"empty", tenant_id:17});
      if (path === "/api/v1/knowledge-bases/empty/knowledge") return ok([]);
      if (path === "/api/v1/knowledge-bases/test/knowledge")
        return ok(bearer === "Bearer empty" ? [] : [doc]);
      if (path === "/api/v1/knowledge/sample") return ok(doc);
      if (path === "/api/v1/chunks/sample") return ok([chunk]);
      if (path === "/api/v1/chunks/by-id/block") return ok(chunk);
      if (path !== "/api/v1/knowledge-bases/test") return res.writeHead(404).end();
      res.end(
        JSON.stringify({
          success: true,
          data: { id: "test", tenant_id: 17, indexing_strategy: { graph_enabled: false } },
        }),
      );
      return;
    }
    if (req.headers["x-api-key"] !== key) {
      res.writeHead(401).end();
      return;
    }
    if (req.url === "/api/datasources/dbs") {
      res.end(
        JSON.stringify({
          data: [
            { id: "west", name: "newdb" },
            { id: "east", name: "Other" },
          ],
        }),
      );
      return;
    }
    if (req.url === "/api/semantic-compilation/status") {
      res.end(JSON.stringify({ running: false, calculated: true }));
      return;
    }
    if (req.url === "/api/model/export") {
      let body = "";
      for await (const part of req) body += part;
      assert.deepEqual(JSON.parse(body), { databases: ["west"], format: "auto_ontology" });
      res.end(stringify(yaml));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const endpoint = "http://127.0.0.1:" + server.address().port;
  const db = postgres(pg.href);
  let browser;
  let id;
  async function call(action, args = {}) {
    const res = await fetch(base + "/api/ontology", {
      method: "POST",
      headers: { "content-type": "application/json", "x-ontology": "workbench" },
      body: JSON.stringify({ id, action, ...args }),
    });
    const data = await res.json();
    assert.ok(res.ok, data.error ?? String(res.status));
    return data;
  }
  try {
    browser = await chromium.launch({ channel: "msedge", headless: true });
    const p = await browser.newPage();
    p.setDefaultTimeout(50000);
    id = (
      await call("create", {
        name: "集成页面验证 " + Date.now(),
        draft: { concepts: [], relations: [] },
      })
    ).id;
    await p.goto(base + "/ontology/integrations?node=" + id, { timeout: 120000 });
    const ao = p.getByRole("article", { name: "Auto-Ontology", exact: true }),
      wk = p.getByRole("article", { name: "WeKnora", exact: true });
    await p.getByRole("heading", { name: "第三方集成" }).waitFor();
    async function add(card, name, scope, wk) {
      await card.getByRole("button", { name: "添加连接" }).click();
      await card.getByLabel("连接名称").fill(name);
      await card.getByLabel("服务根地址").fill(endpoint);
      if (wk) await card.getByLabel("知识库 ID", { exact: true }).fill(scope);
      if (wk) {
        await card.getByLabel("租户 ID", { exact: false }).fill("17");
        await card.getByLabel("凭据类型").selectOption("bearer");
      }
      await card.getByLabel("访问凭据").fill(wk ? wkKey : "wrong-test-key");
      if (!wk) {
        await card.getByRole("button", { name: "读取数据库" }).click();
        await card.getByRole("alert").filter({ hasText: "无法读取" }).waitFor();
        await card.getByLabel("访问凭据").fill(key);
        await card.getByRole("button", { name: "读取数据库" }).click();
        await card.getByLabel("数据库名称").selectOption({ label: "newdb" });
        assert.equal(await card.getByLabel("数据库名称").inputValue(), scope);
      }
      await card.getByRole("button", { name: "保存连接" }).click();
      await card.getByRole("button", { name: "测试读取" }).waitFor();
    }
    await add(ao, "目录测试", "west", false);
    await ao.getByRole("button", { name: "编辑连接" }).click();
    await ao.getByLabel("数据库名称").locator("option[value=west]").waitFor({ state: "attached" });
    assert.equal(await ao.getByLabel("数据库名称").inputValue(), "west");
    await ao.getByLabel("访问凭据").fill(key);
    assert.equal(await ao.getByLabel("数据库名称").inputValue(), "");
    await ao.getByRole("button", { name: "读取数据库" }).click();
    await ao.getByLabel("数据库名称").selectOption({ label: "newdb" });
    await ao.getByRole("button", { name: "保存连接" }).click();
    await ao.getByRole("button", { name: "测试读取" }).click();
    await ao.getByText(/只读目录可用.*2 个对象/).waitFor();
    console.log("Auto-Ontology: denied key, rotated key, scoped native export and parse OK");
    await add(wk, "文档测试", "test", true);
    await wk.getByRole("button", { name: "测试读取" }).click();
    await wk.getByText(/知识库可读.*图关闭/).waitFor();
    const [saved] =
      await db`select id,config from ont_sources where model_id=${id} and kind='weknora'`;
    for (const replacement of ["wrong-test-key", "list-only", "empty"]) {
      await wk.getByRole("button", { name: "更新凭据" }).click();
      await wk.getByLabel("访问凭据").fill(replacement);
      await wk.getByRole("button", { name: "保存连接" }).click();
      await wk
        .getByRole("alert")
        .filter({ hasText: /无法读取|已保留原连接/ })
        .waitFor();
      const [after] = await db`select config from ont_sources where id=${saved.id}`;
      assert.ok(after.config.sealed === saved.config.sealed);
      await call("source-probe", { source: saved.id });
      await p.reload();
    }
    console.log(
      "PASS WeKnora rejected incorrect, list-only and unverifiable replacements without overwriting the key",
    );
    await p.reload();
    await wk.getByRole("button", { name: "停用" }).click();
    await wk.getByRole("button", { name: "启用" }).waitFor();
    assert.ok(await wk.getByRole("button", { name: "测试读取" }).isDisabled());
    await wk.getByRole("button", { name: "启用" }).click();
    await wk.getByRole("button", { name: "测试读取" }).click();
    await wk.getByText(/知识库可读.*图关闭/).waitFor();
    console.log("WeKnora: Bearer, tenant header, refresh, disable and re-enable OK");
    const publicData = JSON.stringify(await call("sources"));
    assert.ok(
      !publicData.includes(key) && !publicData.includes(wkKey) && !publicData.includes("sealed"),
    );
    const rows = await db`select config from ont_sources where model_id=${id}`;
    assert.equal(rows.length, 2);
    assert.ok(
      rows.every(
        (x) =>
          x.config.sealed && !JSON.stringify(x).includes(wkKey) && !JSON.stringify(x).includes(key),
      ),
    );
    await ao.getByRole("link", { name: /打开建模建议/ }).click();
    await p.getByRole("heading", { name: "选择建模依据" }).waitFor();
    assert.ok(
      await p
        .getByRole("combobox")
        .filter({ has: p.getByRole("option", { name: /目录测试/ }) })
        .count(),
    );
    console.log("Encrypted storage, no returned secret, existing discovery workflow OK");
    const connect = (scope, token) => call("source-connect", {
      name: "文档验证", connection: {kind:"weknora",endpoint,scope,tenant:"17",auth:"bearer",token}
    });
    const renewed = await connect("test","renewed");
    assert.equal(renewed.source,saved.id);
    assert.equal(renewed.verifiedChunks,true);
    const [changed] = await db`select config from ont_sources where id=${saved.id}`;
    assert.ok(changed.config.sealed !== saved.config.sealed);
    const empty = await connect("empty","empty");
    assert.equal(empty.verifiedChunks,false);
    console.log("PASS verified rotation and new empty knowledge base");

    const auto = (await call("sources")).connections.find((s) => s.kind === "auto");
    const jobs = [];
    for (const state of ["queued", "running", "failed"]) {
      const job = await call("ai-queue", {
        source: auto.id,
        revision: 1,
        goal: "采购目录",
        key: randomUUID(),
        consent: true,
      });
      jobs.push(job.id);
      if (state !== "queued")
        await db`update ont_jobs set state=${state}, lease='fixture', lease_until=now()+interval '2 minutes' where id=${job.id} and model_id=${id}`;
    }
    const unrelated = await call("ai-queue", {
      revision: 1,
      goal: "独立建模",
      key: randomUUID(),
      consent: true,
    });
    await call("auto-connect", { source: auto.id, name: "切换数据库", database: "east" });
    const cancelled =
      await db`select state,lease,lease_until,input from ont_jobs where model_id=${id} and id in ${db(jobs)}`;
    assert.equal(cancelled.length, 3);
    assert.ok(
      cancelled.every(
        (j) => j.state === "cancelled" && !j.lease && !j.lease_until && !j.input.sealed,
      ),
    );
    const [other] =
      await db`select state,input from ont_jobs where model_id=${id} and id=${unrelated.id}`;
    assert.ok(other.state === "queued" && other.input.sealed);
    console.log(
      "PASS database switch cancels queued, running and retryable jobs while preserving independent work",
    );

    await p.goto(base + "/ontology");
    await p.getByRole("link", { name: "第三方集成", exact: true }).click();
    await p
      .getByRole("article", { name: "WeKnora", exact: true })
      .getByRole("button", { name: "添加连接" })
      .waitFor();
    writeFileSync(
      out + "/hub.json",
      JSON.stringify(
        {
          build,
          tested: new Date(),
          provider: "HTTP fixtures",
          browser: "Edge",
          autoScope: "west",
          checks: [
            "credential rotation",
            "WeKnora failed rotations preserve working credentials",
            "verified rotation and empty library registration",
            "source switch cancels dependent jobs only",
            "encrypted storage",
            "tenant selection",
            "disable and re-enable",
            "navigate to discovery",
            "no secrets in response",
          ],
        },
        null,
        2,
      ),
    );
    console.log("PASS hub");
  } finally {
    if (id) await call("archive", { revision: 1 }).catch(() => {});
    await browser?.close();
    server.closeAllConnections();
    server.close();
    await db.end();
  }
} finally {
  if (app.exitCode === null) {
    const done = once(app, "exit");
    app.kill();
    await done;
  }
}
