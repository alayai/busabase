import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const root = ".tmp/evidence/release/";
const suite = JSON.parse(readFileSync(root + "unit.json", "utf8"));
const failed = readFileSync(".tmp/release-core-suite.log", "utf8");
const files = [
  ...new Set([...failed.matchAll(/^ FAIL {2}([^ ]+\.test\.tsx?) /gm)].map((m) => m[1])),
];
assert.ok(
  files.length &&
    files.every((f) => /^(tests|src)\/[\w./-]+\.test\.tsx?$/.test(f) && !f.includes("..")),
);
const report = {
  build: readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim(),
  suite,
  files,
  attempts: [],
};
for (let i = 1; i <= 3; i++) {
  const r = spawnSync(
    process.execPath,
    [
      "../../node_modules/vitest/vitest.mjs",
      "run",
      ...files,
      "--maxWorkers=1",
      "--reporter=default",
    ],
    {
      cwd: "packages/busabase-core",
      windowsHide: true,
      encoding: "utf8",
      timeout: 240000,
      env: {
        ...process.env,
        NODE_ENV: "test",
        PG_DATABASE_URL: "",
        STORAGE_URL: "",
        ONTOLOGY_TEAM: "0",
      },
    },
  );
  const summary = r.stdout
    .split(/\r?\n/)
    .filter((l) => /^\s*(Test Files|Tests\s+\d|Duration)/.test(l));
  console.log(i, r.status, summary);
  report.attempts.push({ i, status: r.status, summary });
  writeFileSync(root + "serial.json", JSON.stringify(report, null, 2));
  if (r.status !== 0) {
    console.error(r.stderr.slice(-1200));
    process.exitCode = 1;
  }
}
