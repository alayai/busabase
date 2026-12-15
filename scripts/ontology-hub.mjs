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
const build = readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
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
mkdirSync(".tmp/evidence/release", { recursive: true });
const fd = openSync(".tmp/qa-hub.log", "a");
const app = spawn(process.execPath, ["server.js"], {
  cwd: "apps/busabase/.next/standalone/apps/busabase",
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
});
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
    if (req.url === "/api/v1/knowledge-bases/test") {
      if (req.headers.authorization !== "Bearer " + wkKey || req.headers["x-tenant-id"] !== "17") {
        res.writeHead(403).end();
        return;
      }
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

    await p.goto(base + "/ontology");
    await p.getByRole("link", { name: "第三方集成", exact: true }).click();
    await p
      .getByRole("article", { name: "WeKnora", exact: true })
      .getByRole("button", { name: "添加连接" })
      .waitFor();
    writeFileSync(
      ".tmp/evidence/release/hub.json",
      JSON.stringify(
        {
          build,
          tested: new Date(),
          provider: "HTTP fixtures",
          browser: "Edge",
          autoScope: "west",
          checks: [
            "credential rotation",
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
