// Run against a separate local database and bucket. Never import data from the daily workspace.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";

const env = { ...process.env };
delete env.RESUME_DEMO;
const pg = new URL(env.PG_DATABASE_URL),
  s3 = new URL(env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(s3.host, "127.0.0.1:19000");
assert.equal(pg.pathname, "/ontology");
assert.equal(s3.pathname, "/ontology");
assert.ok(existsSync("apps/busabase/.next/BUILD_ID"), "Build the app first");
const output = ".tmp/evidence";
mkdirSync(output, { recursive: true });
const log = output + "/verification.txt";
writeFileSync(
  log,
  "Build " +
    readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim() +
    " · " +
    new Date().toISOString() +
    "\n",
);
function note(msg) {
  console.log(msg);
  appendFileSync(log, msg + "\n");
}
function run(script, args = [], overrides = {}) {
  const result = spawnSync(process.execPath, ["scripts/ontology-" + script + ".mjs", ...args], {
    env: { ...env, ...overrides },
    encoding: "utf8",
    windowsHide: true,
  });
  note(result.stdout.trim());
  if (result.status !== 0) throw Error(script + " failed " + result.stderr.slice(-1400));
}
async function free(port) {
  const probe = createServer();
  probe.listen(port, "127.0.0.1");
  await once(probe, "listening");
  await new Promise((resolve) => probe.close(resolve));
}
for (const port of [15421, 15422, 19998]) await free(port);
const db = postgres(pg.href, { max: 1 });
try {
  if (!(await db`select 1 from pg_database where datname='ontology_test_mvp'`).length)
    await db`create database ontology_test_mvp`;
} finally {
  await db.end();
}
pg.pathname = "/ontology_test_mvp";
s3.pathname = "/ontology-mvp-test";
Object.assign(env, {
  PG_DATABASE_URL: pg.href,
  STORAGE_URL: s3.href,
  ONTOLOGY_TEST_URL: "http://127.0.0.1:15421",
  ONTOLOGY_LOCAL: "1",
  TEST_OUTAGE: "1",
});
for (const wrong of [
  { PG_DATABASE_URL: "" },
  { PG_DATABASE_URL: "pglite://bad" },
  { STORAGE_URL: "local://bad" },
  { STORAGE_URL: "" },
]) {
  const test = spawnSync(process.execPath, ["scripts/ontology-bootstrap.mjs"], {
    env: { ...env, ...wrong },
    windowsHide: true,
  });
  assert.equal(test.status, 1);
}
note("PASS missing and invalid storage settings rejected");
run("bootstrap");
const children = new Set();
async function start(port) {
  const logfd = openSync(".tmp/qa-" + port + ".log", "a");
  const child = spawn(
    process.execPath,
    [
      "../../node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "-p",
      String(port),
    ],
    {
      cwd: "apps/busabase",
      env: { ...env, STORAGE_URL: port === 15422 ? s3.href.replace(":19000", ":19998") : s3.href },
      windowsHide: true,
      stdio: ["ignore", logfd, logfd],
    },
  );
  closeSync(logfd);
  children.add(child);
  for (let i = 0; i < 40; i++) {
    if (child.exitCode !== null) throw Error("QA server failed to start");
    const result = await fetch("http://127.0.0.1:" + port + "/ontology", {
      signal: AbortSignal.timeout(8000),
    }).then(async response=>{
      await response.text();
      return response.ok;
    }).catch(() => false);
    if (result) return child;
    await delay(250);
  }
  throw Error("QA startup timeout");
}
async function stop(child) {
  if (child.exitCode === null && child.signalCode === null) {
    const done = once(child, "exit");
    child.kill();
    await done;
  }
  children.delete(child);
}
try {
  const app = await start(15421);
  await start(15422);
  run("storage");
  run("browser");
  run("editor");
  const qaDb = postgres(pg.href, { max: 1 });
  try {
    const before = await qaDb`select id from busabase_change_requests where status='approved'`;
    run("conflicts");
    const after = await qaDb`select id from busabase_change_requests where status='approved'`;
    assert.deepEqual(after.map((x) => x.id).sort(), before.map((x) => x.id).sort());
    note("PASS failed automatic writes left no approved CR");
  } finally {
    await qaDb.end();
  }
  const workflow = spawnSync(
    process.execPath,
    [
      "../../node_modules/vitest/vitest.mjs",
      "run",
      "tests/ontology-workflow.test.ts",
      "tests/ontology-visibility.test.ts",
      "--maxWorkers=1",
    ],
    {
      cwd: "packages/busabase-core",
      env: { ...env, ONTOLOGY_WORKFLOW_QA: "1" },
      windowsHide: true,
      encoding: "utf8",
    },
  );
  assert.equal(workflow.status, 0, workflow.stderr.slice(-1200));
  assert.match(workflow.stdout, /2 passed/);
  note(
    "PASS private intermediate Base: denied before grant, 2-hop path verified after grant, denied after revocation",
  );
  note("PASS workflow creation and update rejected duplicate keys in PostgreSQL");
  note("PASS T32 member query plan rejected for a different actor and after intermediate Base access revoked");
  run("paths");
  run("smoke");
  run("faults");
  run("drift");
  run("trial-data");
  run("trial-data");
  run("trial-form");
  run("trial-rehearsal");
  await stop(app);
  await start(15421);
  run("drift", ["--verify"]);
  run("trial-rehearsal", ["--verify"]);
  note("PASS QA processes " + new Date().toISOString());
} finally {
  for (const child of children) await stop(child);
}
