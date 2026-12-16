// Local demonstration of the already published QA result. No catalog writes or import gateway.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const build = readFileSync(".next/BUILD_ID", "utf8").trim();
const report = JSON.parse(
  readFileSync("../../.tmp/evidence/m11/" + build + "/trial/report.json", "utf8"),
);
const slug = report.checks.find((c) => c.namespace)?.namespace;
assert.ok(
  report.finished && report.build === build && report.services.weknora === "trial-18082" && slug,
);
const pg = new URL(process.env.PG_DATABASE_URL);
const s3 = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(pg.pathname, "/ontology");
assert.equal(s3.host, "127.0.0.1:19000");
assert.equal(s3.protocol, "s3:");
pg.pathname = "/ontology_m11_qa";
s3.pathname = "/ontology-m11-qa";
const kb = process.env.ONTOLOGY_M11_WK_KB;
assert.ok(kb && process.env.ONTOLOGY_M11_WK_TOKEN);
Object.assign(process.env, {
  ONTOLOGY_LOCAL: "1",
  ONTOLOGY_TEAM: "0",
  ONTOLOGY_READ_ONLY: "1",
  ONTOLOGY_AI_MODEL: "off",
  PG_DATABASE_URL: pg.href,
  STORAGE_URL: s3.href,
  NEXT_TELEMETRY_DISABLED: "1",
  ONTOLOGY_SOURCE_M11WK: process.env.ONTOLOGY_M11_WK_TOKEN,
  ONTOLOGY_CONNECTIONS: JSON.stringify([
    {
      id: "qawk",
      kind: "weknora",
      endpoint: "http://127.0.0.1:18082",
      auth: "bearer",
      credentialRef: "ONTOLOGY_SOURCE_M11WK",
      tenant: "",
      scopes: [kb],
    },
  ]),
});
delete process.env.ONTOLOGY_M11_WK_TOKEN;
console.log("QA query: http://127.0.0.1:15443/ontology?open=" + slug + "&questions=1");
