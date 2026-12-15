import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";

const pg = new URL(process.env.PG_DATABASE_URL),
  s3 = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(s3.host, "127.0.0.1:19000");
const build = readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
// Isolate tests which change workspace-wide totals/settings, and the scale
// fixture which needs an empty database. All three batches use real storage.
if (process.argv.length === 2) {
  const batches = [
    [
      "--grep-invert",
      "inbox-request-counts.spec.ts|live-sync-reconciliation.spec.ts|space-instructions.spec.ts|record-review-history-scale.spec.ts",
    ],
    [
      "inbox-request-counts.spec.ts",
      "live-sync-reconciliation.spec.ts",
      "space-instructions.spec.ts",
      "--workers=1",
    ],
    ["record-review-history-scale.spec.ts", "--workers=1"],
  ];
  const results = [];
  for (const batch of batches) {
    const child = spawn(process.execPath, [process.argv[1], ...batch], {
      stdio: "inherit",
      windowsHide: true,
    });
    const [code] = await once(child, "exit");
    results.push(code);
  }
  assert.ok(
    results.every((code) => code === 0),
    "One or more isolated Playwright batches failed",
  );
  const reports = ["browser", "scoped-retry", "history-browser"].map((n) =>
    JSON.parse(readFileSync(".tmp/evidence/release/" + n + ".json", "utf8")),
  );
  assert.ok(
    reports.every(
      (r) => r.build === build && r.code === 0 && r.stats.unexpected === 0 && r.stats.skipped === 0,
    ),
  );
  const count = reports.reduce((sum, r) => sum + r.stats.expected + r.stats.flaky, 0);
  assert.equal(count, 227, "Default Playwright coverage changed. Check the test inventory.");
  writeFileSync(
    ".tmp/evidence/release/browser-batches.json",
    JSON.stringify({ build, count, results, reports }, null, 2),
  );
  console.log("PASS", count, "unique browser cases in three isolated databases");
  process.exit(0);
}
const base = "http://127.0.0.1:15431";
assert.equal(
  await fetch(base).then(
    () => true,
    () => false,
  ),
  false,
  "QA port busy",
);
const instance = "ont_pw_" + randomUUID().slice(0, 8);
const admin = postgres(pg.href, { max: 1 });
try {
  await admin`create database ${admin(instance)}`;
} finally {
  await admin.end();
}
pg.pathname = "/" + instance;
s3.pathname = "/" + instance.replaceAll("_", "-");
const env = {
  ...process.env,
  SANDAGENT_WORKDIR: resolve(".tmp", "airapp-" + instance),
  ONTOLOGY_PRODUCTION_TEST: "1",
  LIVE_SYNC_E2E_ISOLATED_OSS: "1",
  BUSABASE_LOCAL_INSTRUCTIONS_ACCEPTANCE: "1",
  BUSABASE_PRIVATE_STORAGE: "1",
  PG_DATABASE_URL: pg.href,
  STORAGE_URL: s3.href,
  APP_ENV: "SELF-HOSTED",
  ONTOLOGY_LOCAL: "0",
  ONTOLOGY_TEAM: "0",
  ONTOLOGY_READ_ONLY: "0",
  PORT: "15431",
  HOSTNAME: "127.0.0.1",
  PLAYWRIGHT_PORT: "15431",
  PLAYWRIGHT_BASE_URL: base,
  NEXT_TELEMETRY_DISABLED: "1",
  ONTOLOGY_CONNECTIONS: "[]",
};
for (const k of Object.keys(env))
  if (
    /^(WEKNORA|ONTOLOGY_SOURCE_|ONTOLOGY_MCP_|ONTOLOGY_BOOTSTRAP|ONTOLOGY_CLIENT_SECRET|BUDA_|OPENAI_)/i.test(
      k,
    )
  )
    delete env[k];
const out = ".tmp/evidence/release/";
mkdirSync(out, { recursive: true });
const start = async (args, cwd, log) => {
  const fd = openSync(".tmp/" + log + ".log", "w");
  const app = spawn(process.execPath, args, {
    cwd,
    env,
    windowsHide: true,
    stdio: ["ignore", fd, fd],
  });
  closeSync(fd);
  return app;
};
async function step(args, cwd, name) {
  const app = await start(args, cwd, name);
  const [code] = await once(app, "exit");
  console.log(name, code);
  return code;
}
assert.equal(await step(["scripts/ontology-bootstrap.mjs"], ".", "pw-bootstrap"), 0);
if (process.argv.includes("record-review-history-scale.spec.ts")) {
  env.ONTOLOGY_HISTORY_TEST = "1";
  env.ONTOLOGY_BUILD_ID = build;
  env.HISTORY_VERIFY_OUTPUT = resolve(out, "history.json");
  env.HISTORY_SCALE_FIXTURE = env.HISTORY_VERIFY_OUTPUT;
  assert.equal(
    await step(
      ["--conditions=react-server", "--import", "tsx", "scripts/verify-record-history-scale.ts"],
      "packages/busabase-core",
      "pw-history",
    ),
    0,
  );
} else
  assert.equal(
    await step(
      ["--conditions=react-server", "--import", "tsx", "src/db/seed/seed-all.ts"],
      "apps/busabase",
      "pw-seed",
    ),
    0,
  );
const server = await start(
  ["server.js"],
  "apps/busabase/.next/standalone/apps/busabase",
  "pw-server",
);
try {
  for (let i = 0; i < 60; i++) {
    await delay(300);
    assert.equal(server.exitCode, null);
    if (
      await fetch(base + "/dashboard/local").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
  }
  const args = [
    "../../node_modules/@playwright/test/cli.js",
    "test",
    "--config=playwright.ontology.config.ts",
    ...process.argv.slice(2),
  ];
  const started = new Date();
  const code = await step(args, "apps/busabase", "pw-browser");
  assert.ok(existsSync(".tmp/upstream-results.json"));
  const report = JSON.parse(readFileSync(".tmp/upstream-results.json", "utf8"));
  const failures = [];
  function visit(s) {
    for (const spec of s.specs ?? [])
      for (const test of spec.tests)
        if (test.status === "unexpected")
          failures.push({ file: spec.file, title: spec.title, attempts: test.results.length });
    for (const child of s.suites ?? []) visit(child);
  }
  visit(report);
  const result = {
    build,
    started,
    finished: new Date(),
    engine: "msedge",
    database: instance,
    stats: report.stats,
    code,
    failures,
  };
  writeFileSync(
    out +
      (process.argv[2] === "record-review-history-scale.spec.ts"
        ? "history-browser.json"
        : process.argv[2] === "inbox-request-counts.spec.ts"
          ? "scoped-retry.json"
          : process.argv[2] === "html-preview.spec.ts"
            ? "preview-retest.json"
            : process.argv.length > 2 && process.argv[2] !== "--grep-invert"
              ? "browser-retest.json"
              : "browser.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(result.stats);
  process.exitCode = code ?? 1;
} finally {
  if (server.exitCode === null) {
    const done = once(server, "exit");
    server.kill();
    await done;
  }
}
