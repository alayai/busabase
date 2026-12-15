// Node --import module for a local QA workbench. Use only with the Next start CLI.
import assert from "node:assert/strict";
const pg = new URL(process.env.PG_DATABASE_URL),
  bucket = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(bucket.host, "127.0.0.1:19000");
assert.equal(bucket.protocol, "s3:");
pg.pathname = "/ontology_m910_qa";
bucket.pathname = "/ontology-m910-qa";
Object.assign(process.env, {
  PG_DATABASE_URL: pg.href,
  STORAGE_URL: bucket.href,
  ONTOLOGY_LOCAL: "1",
  ONTOLOGY_TEAM: "0",
  ONTOLOGY_CONNECTIONS: "[]",
  NEXT_TELEMETRY_DISABLED: "1",
});
