// Run from the repository root with Node 24, after the local stack is ready.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";

const output = ".tmp/evidence/release";
mkdirSync(output, { recursive: true });
const flags = new Set(process.argv.slice(2));
const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: "1",
  ONTOLOGY_TEAM: "0",
  ONTOLOGY_READ_ONLY: "0",
  ONTOLOGY_CONNECTIONS: "[]",
};
for (const key of [
  "ONTOLOGY_LOCAL",
  "ONTOLOGY_BOOTSTRAP",
  "ONTOLOGY_MCP_TOKEN",
  "ONTOLOGY_MCP_MODELS",
  "ONTOLOGY_CLIENT_SECRET",
  "ONTOLOGY_ISSUER",
  "ONTOLOGY_ORIGIN",
])
  delete env[key];
const database = new URL(env.PG_DATABASE_URL),
  bucket = new URL(env.STORAGE_URL);
assert.equal(database.host, "127.0.0.1:15432");
assert.equal(database.pathname, "/ontology");
assert.equal(bucket.host, "127.0.0.1:19000");
assert.equal(bucket.pathname, "/ontology");
const target = flags.has("--retry-core")
  ? "retry-core"
  : flags.has("--unit")
    ? "unit"
    : flags.has("--isolated")
      ? "isolated"
      : "accept";
const report = {
  started: new Date(),
  node: process.version,
  steps: [],
  build: existsSync("apps/busabase/.next/BUILD_ID")
    ? readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim()
    : undefined,
};
const save = () => writeFileSync(output + "/" + target + ".json", JSON.stringify(report, null, 2));
async function step(label, args, cwd = ".", options = {}) {
  const log = ".tmp/release-" + label + ".log";
  const fd = openSync(log, "w");
  const start = Date.now();
  const child = spawn(process.execPath, args, {
    cwd,
    windowsHide: true,
    env: { ...env, ...options },
    stdio: ["ignore", fd, fd],
  });
  closeSync(fd);
  const [exitCode, signal] = await once(child, "exit");
  const text = readFileSync(log, "utf8");
  const summary = stripVTControlCharacters(text)
    .split(/\r?\n/)
    .filter((x) =>
      /^\s*(?:Test Files|Tests\s+\d|Duration\s+\d|PASS |✓ Compiled|Turbopack build encountered)/.test(
        x,
      ),
    )
    .map((x) => x.trim().slice(0, 210));
  report.steps.push({ label, exitCode, signal, ms: Date.now() - start, summary });
  save();
  console.log(label, exitCode, summary.slice(-3).join(" · "));
  if (exitCode !== 0) throw Error(label + " failed, see " + log);
}
const coreTests =
  "unified-grep dump-business-coverage view-group-summary unified-grep-owner-prompts-budget dump-blob-parts storage-cleanup airapp-agent-preview-http dump-blob-crash vault-internal-writers row-height-persistence workflow-sandbox-schedule dump-schema-coverage cms-demo-seed"
    .split(" ")
    .map((n) => "tests/" + n + ".test.ts");
const vitest = [
  "../../node_modules/vitest/vitest.mjs",
  "run",
  "--maxWorkers=2",
  "--hookTimeout=120000",
  "--testTimeout=120000",
];
if (target !== "accept") {
  const testEnv = { NODE_ENV: "test", PG_DATABASE_URL: "", STORAGE_URL: "" };
  const exclusive = ["tests/close-db.test.ts", "tests/unified-grep.test.ts"];
  if (target === "unit") {
    await step("web-suite", vitest, "apps/busabase", testEnv);
    await step("storage-suite", [...vitest, "storage"], "packages/openlib", testEnv);
    await step(
      "core-suite",
      [...vitest, ...exclusive.map((file) => "--exclude=" + file)],
      "packages/busabase-core",
      testEnv,
    );
  }
  if (target === "unit" || target === "isolated") {
    await step(
      "core-isolated",
      [...vitest.filter((arg) => !arg.startsWith("--maxWorkers")), "--maxWorkers=1", ...exclusive],
      "packages/busabase-core",
      testEnv,
    );
  } else await step("core-retry", [...vitest, ...coreTests], "packages/busabase-core", testEnv);
} else {
  if (!flags.has("--reuse-build")) {
    for (const p of ["packages/busabase-core", "apps/busabase"])
      await step("types-" + p.split("/")[1], [
        "node_modules/typescript/bin/tsc",
        "--noEmit",
        "-p",
        p,
        "--pretty",
        "false",
      ]);
    await step("build", ["../../node_modules/next/dist/bin/next", "build"], "apps/busabase");
    await step("pack", ["apps/busabase/scripts/pack-standalone.mjs"]);
  }
  const id = () => readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
  report.build = id();
  assert.ok(existsSync("apps/busabase/.next/standalone/apps/busabase/server.js"));
  for (const stage of [
    "verify",
    "integrations",
    "m6",
    "team",
    "agent",
    "release",
    "hub",
    "recovery",
    ...(flags.has("--cluster") ? ["cluster"] : []),
    ...(flags.has("--scale") ? ["scale"] : []),
  ]) {
    await step(
      stage,
      ["scripts/ontology-" + stage + ".mjs", ...(stage === "recovery" ? ["drill"] : [])],
      ".",
      { ONTOLOGY_LOCAL: "1" },
    );
    assert.equal(id(), report.build, "Next build changed while verifying");
  }
  await step("quality", ["--import", "tsx", "scripts/ontology-quality.ts"]);
  await step("health", ["scripts/ontology-health.mjs", "--verify-alert"]);
  for (const path of [
    "verification.txt",
    "integrations.txt",
    "m6/checks.txt",
    "release/team.txt",
    "release/agent.json",
    "release/application.json",
    "release/quality.json",
    "release/health.json",
    "release/hub.json",
  ]) {
    assert.ok(
      readFileSync(".tmp/evidence/" + path, "utf8").includes(report.build),
      "Evidence belongs to another build: " + path,
    );
  }
}
report.finished = new Date();
save();
console.log("PASS", target, report.build ?? "Vitest");
