import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";

const pg = new URL(process.env.PG_DATABASE_URL),
  s3 = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(s3.host, "127.0.0.1:19000");
pg.pathname = "/ontology_test_mvp";
s3.pathname = "/ontology-mvp-test";
const env = {
  ...process.env,
  ONTOLOGY_TEAM: "0",
  ONTOLOGY_LOCAL: "1",
  ONTOLOGY_CONNECTIONS: "[]",
  PG_DATABASE_URL: pg.href,
  STORAGE_URL: s3.href,
  NEXT_TELEMETRY_DISABLED: "1",
};
const out = ".tmp/evidence/release/";
mkdirSync(out, { recursive: true });
const build = readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
const report = { build, start: new Date(), results: [], publish: [], timing: {} };
const save = () => writeFileSync(out + "application.json", JSON.stringify(report, null, 2));
function pass(result) {
  report.results.push(result);
  console.log("PASS", result);
  save();
}
let server, browser;
const origin = "http://127.0.0.1:15429";
async function stop() {
  if (server && server.exitCode === null && server.signalCode === null) {
    const done = once(server, "exit");
    server.kill();
    await done;
  }
}
async function start(mode) {
  await stop();
  const standalone = mode === "package";
  const cwd = standalone ? "apps/busabase/.next/standalone/apps/busabase" : "apps/busabase";
  if (standalone) assert.equal(readFileSync(cwd + "/.next/BUILD_ID", "utf8").trim(), build);
  const fd = openSync(".tmp/qa-release.log", "a");
  server = spawn(
    process.execPath,
    standalone
      ? ["server.js"]
      : [
          "../../node_modules/next/dist/bin/next",
          "start",
          "--hostname",
          "127.0.0.1",
          "-p",
          "15429",
        ],
    {
      cwd,
      windowsHide: true,
      env: {
        ...env,
        HOSTNAME: "127.0.0.1",
        PORT: "15429",
        ONTOLOGY_READ_ONLY: mode === "maintenance" ? "1" : "0",
      },
      stdio: ["ignore", fd, fd],
    },
  );
  closeSync(fd);
  for (let i = 0; i < 100; i++) {
    await delay(250);
    assert.equal(server.exitCode, null, "service stopped");
    if (
      await fetch(origin + "/ontology").then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
  }
  throw Error("Startup timeout");
}
async function api(action, body = {}, allowed = [200]) {
  const result = await fetch(origin + "/api/ontology", {
    method: "POST",
    headers: { "x-ontology": "workbench", "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...body }),
    signal: AbortSignal.timeout(45000),
  });
  const data = await result.json();
  assert.ok(allowed.includes(result.status), action + " " + result.status + " " + data.error);
  return { data, status: result.status };
}
const invoke = async (action, p) => (await api(action, p)).data;
const stats = (values) => {
  const s = values.slice().sort((a, b) => a - b);
  return {
    samples: s.length,
    p50: s[Math.ceil(s.length * 0.5) - 1],
    p95: s[Math.ceil(s.length * 0.95) - 1],
    max: s.at(-1),
  };
};
const draft = {
  concepts: Array.from({ length: 100 }, (_, i) => ({
    id: "c" + i,
    label: "类型 Type " + i,
    props: Array.from({ length: 10 }, (_, j) => ({
      id: "f" + i + "_" + j,
      label: "属性 Field " + j,
      key: !j,
      required: !j,
      kind: "text",
    })),
  })),
  relations: Array.from({ length: 200 }, (_, i) => ({
    id: "r" + i,
    label: "关联 " + i,
    from: "c" + (i % 100),
    to: "c" + ((i + 1 + Math.floor(i / 100)) % 100),
    inverse: "反向 " + i,
    min: 0,
    many: true,
  })),
};
try {
  assert.equal(
    await fetch(origin + "/ontology").then(
      () => true,
      () => false,
    ),
    false,
    "release port busy",
  );
  await start("normal");
  const large = await invoke("create", { name: "大图 " + randomUUID().slice(0, 7), draft });
  let revision = 1;
  const saves = [],
    reads = [];
  for (let i = 0; i < 100; i++) {
    const start = performance.now();
    draft.concepts[0].description = "修订 " + i;
    const next = await invoke("save", { id: large.id, revision, draft });
    saves.push(performance.now() - start);
    revision = next.revision;
    const t = performance.now();
    const data = await invoke("get", { id: large.id });
    reads.push(performance.now() - t);
    assert.equal(data.model.draft.concepts[0].description, "修订 " + i);
    assert.equal(data.model.draft.relations.length, 200);
  }
  report.timing.save = stats(saves);
  report.timing.get = stats(reads);
  pass("100 API save/read cycles for 100 types, 1000 fields, 200 relations");
  browser = await chromium.launch({ channel: "msedge" });
  const page = await browser.newPage({ viewport: { width: 1440, height: 980 } });
  page.setDefaultTimeout(25000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const timings = [];
  for (let i = 0; i < 10; i++) {
    const ts = performance.now();
    await page.goto(origin + "/ontology?open=" + large.namespace);
    const more = page.getByRole("button", { name: /展开更多/ });
    await more.waitFor();
    await page.locator(".react-flow__node").first().waitFor();
    timings.push(performance.now() - ts);
  }
  report.timing.open = stats(timings);
  const more = page.getByRole("button", { name: /展开更多/ });
  await more.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /40\/100/ }).waitFor();
  await page.waitForTimeout(550);
  await page.screenshot({ path: out + "canvas.png" });
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.screenshot({ path: out + "mobile.png" });
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto(origin + "/ontology/integrations?node=" + large.id);
  await page.getByRole("heading", { name: "第三方集成" }).waitFor();
  await page.getByText("WeKnora", { exact: true }).first().waitFor();
  await page.getByText("Auto-Ontology", { exact: true }).first().waitFor();
  await page.screenshot({ path: out + "integrations.png" });
  assert.deepEqual(errors, []);
  pass("Edge keyboard expansion, bilingual model, narrow screen and connection hub");
  await browser.close();
  browser = undefined;
  const light = { concepts: [draft.concepts[0]], relations: [] };
  const item = await invoke("create", { name: "并发 " + randomUUID().slice(0, 7), draft: light });
  const id = item.id;
  await invoke("provision", { id, revision: 1 });
  const get = () => invoke("get", { id });
  for (let i = 1; i <= 10; i++) {
    const { model } = await get();
    model.draft.concepts[0].label = "第 " + i + " 版";
    const saved = await invoke("save", { id, draft: model.draft, revision: model.revision });
    const { cr } = await invoke("submit", { id, revision: saved.revision });
    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        api("publish", { id, cr, revision: saved.revision }, [200, 409]),
      ),
    );
    const live = await get();
    report.publish.push({
      round: i,
      ok: results.filter((r) => r.status === 200).length,
      versions: live.history.length,
      events: live.events.length,
    });
    save();
    assert.equal(live.model.active, i);
    assert.equal(live.history.length, i);
    assert.equal(live.events.length, i);
    assert.equal(report.publish.at(-1).ok, 1);
  }
  pass("10 rounds x 20 concurrent publications, one winner and one event each");
  const snapshot = await get();
  await start("maintenance");
  assert.equal((await get()).activeDigest, snapshot.activeDigest);
  await api("save", { id, revision: snapshot.model.revision, draft: snapshot.model.draft }, [409]);
  await start("normal");
  assert.equal((await get()).activeDigest, snapshot.activeDigest);
  const revert = await invoke("restore", { id, revision: snapshot.model.revision, version: 1 });
  const { cr } = await invoke("submit", { id, revision: revert.revision });
  await invoke("publish", { id, revision: revert.revision, cr });
  const restored = await get();
  assert.equal(restored.model.active, 11);
  assert.equal(restored.activeDigest, snapshot.history.at(-1).digest);
  pass("T42 read-only maintenance, resume, rollback v1 as v11 with v10 retained");
  if (existsSync("apps/busabase/.next/standalone/apps/busabase/server.js")) {
    await start("package");
    assert.equal((await get()).activeDigest, restored.activeDigest);
    pass("Packaged server readback");
  }
  report.end = new Date();
  save();
  assert.ok(report.timing.save.p95 <= 500, "save latency");
  assert.ok(report.timing.open.p95 <= 2000, "open latency");
} finally {
  await browser?.close();
  await stop();
}
