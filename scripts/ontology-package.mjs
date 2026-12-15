// Package only the standalone output and validate a cold start outside the repository.

import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import {
  closeSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import postgres from "postgres";

const read = (p) => JSON.parse(readFileSync(p, "utf8"));
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const output = resolve(".tmp/evidence/release");
const acceptance = read(join(output, "accept.json"));
const restore = read(join(output, "restore.json"));
const build = readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
assert.match(build, /^[a-zA-Z0-9_-]+$/);
assert.equal(acceptance.build, build);
assert.ok(acceptance.finished && acceptance.steps.every((s) => s.exitCode === 0));
assert.match(restore.target, /^ont_restore_[a-f0-9]{12}$/);
assert.equal(restore.Bucket, restore.target.replaceAll("_", "-"));
const database = new URL(process.env.PG_DATABASE_URL),
  bucket = new URL(process.env.STORAGE_URL);
assert.equal(database.host, "127.0.0.1:15432");
assert.equal(bucket.host, "127.0.0.1:19000");
database.pathname = "/" + restore.target;
bucket.pathname = "/" + restore.Bucket;
const root = realpathSync("apps/busabase/.next/standalone");
const dist = resolve(".tmp/releases", build);
mkdirSync(dist, { recursive: true });
const temp = mkdtempSync(join(tmpdir(), "ontology-package-"));
const stage = join(temp, "stage"),
  isolated = join(temp, "isolated");
const archive = join(dist, "new-ontology-" + build + "-win-x64.zip");
const runtimeState = join(root, "apps", "busabase", ".tmp");
const entries = readdirSync(root, { recursive: true, withFileTypes: true });
for (const f of entries) {
  const path = join(f.parentPath, f.name);
  if (path === runtimeState || path.startsWith(runtimeState + sep)) continue;
  const actual = realpathSync(path);
  assert.ok(actual.startsWith(root + sep), "Non-portable link " + relative(root, path));
  assert.ok(
    !/^(\.env($|\.)|\.tmp$)|\.(log|pem|dump|local)$|realm\.json$/i.test(f.name),
    "Private path " + relative(root, path),
  );
}
const pg = postgres(database.href, { max: 1 });
let app, browser;
try {
  cpSync(root, stage, {
    recursive: true,
    dereference: true,
    filter: (src) => src !== runtimeState,
  });
  for (const f of readdirSync(stage, { recursive: true, withFileTypes: true })) {
    assert.ok(
      !/^(\.env($|\.)|\.tmp$)|\.(log|pem|dump|local)$|realm\.json$/i.test(f.name),
      "Private path in staging",
    );
  }
  mkdirSync(isolated);
  const tar = process.platform === "win32" ? "tar.exe" : "bsdtar";
  execFileSync(tar, ["-a", "-cf", archive, "-C", stage, "."], {
    windowsHide: true,
    timeout: 300000,
  });
  execFileSync(tar, ["-xf", archive, "-C", isolated], { windowsHide: true, timeout: 300000 });
  const cwd = join(isolated, "apps/busabase");
  assert.equal(readFileSync(join(cwd, ".next/BUILD_ID"), "utf8").trim(), build);
  const origin = "http://127.0.0.1:15430";
  assert.equal(
    await fetch(origin + "/ontology").then(
      () => true,
      () => false,
    ),
    false,
  );
  const fd = openSync(".tmp/isolated-package.log", "a");
  app = spawn(process.execPath, ["server.js"], {
    cwd,
    windowsHide: true,
    env: {
      ...process.env,
      NODE_PATH: "",
      PG_DATABASE_URL: database.href,
      STORAGE_URL: bucket.href,
      ONTOLOGY_TEAM: "0",
      ONTOLOGY_LOCAL: "1",
      ONTOLOGY_CONNECTIONS: "[]",
      ONTOLOGY_READ_ONLY: "1",
      NEXT_TELEMETRY_DISABLED: "1",
      HOSTNAME: "127.0.0.1",
      PORT: "15430",
    },
    stdio: ["ignore", fd, fd],
  });
  closeSync(fd);
  async function api(action, body = {}) {
    const r = await fetch(origin + "/api/ontology", {
      method: "POST",
      headers: { "x-ontology": "workbench", "content-type": "application/json" },
      body: JSON.stringify({ action, ...body }),
    });
    assert.equal(r.status, 200, action + " failed");
    return r.json();
  }
  for (let attempt = 0; attempt < 60; attempt++) {
    await delay(350);
    assert.equal(app.exitCode, null, "Packaged server exited");
    if (
      await fetch(origin + "/ontology").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
  }
  const data = await api("list");
  assert.ok(data.models.length);
  const [asset] =
    await pg`select a.model_id,a.id,a.sha256 from ont_assets a join busabase_nodes n on n.id=a.model_id where a.space_id='local' and a.state='ready' and n.archived_at is null and n.deleted_at is null order by a.created_at desc limit 1`;
  assert.ok(asset);
  const file = await api("download", { id: asset.model_id, asset: asset.id });
  assert.equal(sha(Buffer.from(file.data, "base64")), asset.sha256);
  const [sample] =
    await pg`select m.id,m.namespace from ont_models m join busabase_nodes n on n.id=m.id where m.space_id='local' and m.active>0 and n.name like 'M6 maintenance%' and n.archived_at is null order by m.created_at desc limit 1`;
  assert.ok(sample);
  const response = await api("query-ask", { id: sample.id, question: "关闭率" });
  assert.equal(response.value, 2 / 3);
  browser = await chromium.launch({ channel: "msedge" });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(origin + "/ontology?open=" + sample.namespace);
  await page.getByRole("button", { name: "指标与问答", exact: true }).click({ timeout: 18000 });
  await page.getByLabel("业务问题").fill("关闭率");
  await page.getByRole("button", { name: "生成计划" }).click();
  await page.getByRole("button", { name: "执行计划" }).click();
  await page.getByText("66.67%", { exact: false }).first().waitFor({ timeout: 15000 });
  assert.deepEqual(errors, []);
  await page.screenshot({ path: join(output, "restored.png"), fullPage: true });
  const bytes = readFileSync(archive);
  const report = {
    build,
    archive: relative(process.cwd(), archive).split(sep).join("/"),
    bytes: bytes.length,
    sha256: sha(bytes),
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    restoredDatabase: restore.target,
    restoredBucket: restore.Bucket,
    objectHashMatched: true,
    query: response.value,
    browser: "Edge",
    tested: new Date(),
  };
  writeFileSync(archive + ".sha256", report.sha256 + "  " + archive.split(sep).at(-1) + "\n");
  writeFileSync(join(output, "package.json"), JSON.stringify(report, null, 2));
  console.log("PASS", report);
} finally {
  await browser?.close();
  if (app && app.exitCode === null) {
    const done = once(app, "exit");
    app.kill();
    await done;
  }
  await pg.end();
  if (realpathSync(temp).startsWith(realpathSync(tmpdir()) + sep + "ontology-package-"))
    rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
}
