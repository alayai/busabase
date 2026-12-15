import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const root = ".tmp/evidence/release";
const json = (name) => JSON.parse(readFileSync(join(root, name), "utf8"));
const accepted = json("accept.json"),
  application = json("application.json"),
  bundle = json("package.json");
const build = accepted.build;
assert.match(build, /^[A-Za-z0-9_-]+$/);
assert.equal(readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim(), build);
assert.ok(accepted.finished && accepted.steps.every((s) => s.exitCode === 0));
assert.equal(bundle.build, build);
assert.equal(application.build, build);
assert.equal(application.publish.length, 10);
assert.ok(
  application.publish.every((r) => r.ok === 1 && r.events === r.round && r.versions === r.round),
);
const digest = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
assert.equal(digest(bundle.archive), bundle.sha256);
const recovered = json("restore.json");
assert.equal(recovered.target, bundle.restoredDatabase);
assert.equal(recovered.Bucket, bundle.restoredBucket);
assert.ok(recovered.missingBlocked && bundle.objectHashMatched && recovered.sessionsRestored === 0);
const dest = join("docs/ontology/evidence", build);
mkdirSync(dest, { recursive: true });
const files = [
  "accept.json",
  "application.json",
  "team.txt",
  "team.png",
  "canvas.png",
  "mobile.png",
  "integrations.png",
  "package.json",
  "restored.png",
  "restore.json",
  "../verification.txt",
  "../integrations.txt",
  "../m6/checks.txt",
  "../m6/questions.json",
];
for (const name of ["scale.json", "cluster.json"])
  if (existsSync(join(root, name))) files.push(name);
// Keep nonzero suite results alongside successful, separately scoped reruns.
if (
  existsSync(join(root, "unit.json")) &&
  json("unit.json").build === build &&
  json("unit.json").steps.some((s) => s.label === "core-suite")
)
  files.push("unit.json");
for (const name of [
  "serial.json",
  "isolated.json",
  "health.json",
  "agent.json",
  "quality.json",
  "browser.json",
  "browser-retries.json",
  "browser-before-isolation.json",
  "browser-batches.json",
  "browser-retest.json",
  "preview-retest.json",
  "storage-tests.json",
  "scoped-retry.json",
  "history.json",
  "history-browser.json",
]) {
  if (existsSync(join(root, name)) && json(name).build === build) files.push(name);
}
if (existsSync(join(root, "hub.json")) && json("hub.json").build === build) files.push("hub.json");
const hashes = {};
for (const name of files) {
  const src = join(root, name);
  if (name.endsWith(".txt") || name.endsWith("questions.json"))
    assert.ok(readFileSync(src, "utf8").includes(build), "Inconsistent build in " + name);
  const target = join(dest, basename(name));
  copyFileSync(src, target);
  hashes[basename(name)] = digest(target);
}
const report = {
  build,
  node: accepted.node,
  archive: bundle.archive,
  archiveSha256: bundle.sha256,
  hashes,
};
writeFileSync(join(dest, "manifest.json"), JSON.stringify(report, null, 2) + "\n");
console.log("PASS", build, Object.keys(hashes).length, "verified artifacts", dest);
