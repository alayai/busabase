import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  CreateBucketCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import postgres from "postgres";

const [mode = "drill", sourceDir] = process.argv.slice(2);
assert.ok(["backup", "restore", "drill"].includes(mode));
const pg = new URL(process.env.PG_DATABASE_URL),
  s3 = new URL(process.env.STORAGE_URL);
if (mode === "drill") {
  assert.equal(pg.host, "127.0.0.1:15432");
  assert.equal(s3.host, "127.0.0.1:19000");
  pg.pathname = "/ontology_test_mvp";
  s3.pathname = "/ontology-mvp-test";
}
const suffix = randomUUID().replaceAll("-", "").slice(0, 12);
const output = resolve(".tmp/evidence/release");
mkdirSync(output, { recursive: true });
const dir =
  mode === "restore"
    ? resolve(sourceDir)
    : resolve(process.env.ONTOLOGY_BACKUP_DIR || ".tmp/backups", suffix);
const db = postgres(pg.href, { max: 2, onnotice: () => {} });
const s = new S3Client({
  endpoint: (s3.searchParams.get("ssl") === "false" ? "http://" : "https://") + s3.host,
  forcePathStyle: true,
  region: s3.searchParams.get("region") || "us-east-1",
  credentials: {
    accessKeyId: decodeURIComponent(s3.username),
    secretAccessKey: decodeURIComponent(s3.password),
  },
});
const sha = (b) => createHash("sha256").update(b).digest("hex");
const dump = join(dir, "database.dump");
const env = {
  ...process.env,
  PGHOST: pg.hostname,
  PGPORT: pg.port || "5432",
  PGUSER: decodeURIComponent(pg.username),
  PGPASSWORD: decodeURIComponent(pg.password),
  PGDATABASE: pg.pathname.slice(1),
};
async function inventory(t) {
  const summary = {};
  for (const name of [
    "ont_models",
    "ont_versions",
    "ont_checks",
    "ont_outbox",
    "ont_assets",
    "ont_candidates",
    "ont_decisions",
    "ont_assertions",
    "ont_assertion_sources",
    "ont_catalogs",
    "ont_import_runs",
    "ont_members",
    "ont_audit",
    "ont_sources",
    "ont_jobs",
    "ont_query_runs",
    "ont_metric_tests",
    "busabase_nodes",
    "busabase_commits",
    "busabase_records",
    "busabase_change_requests",
    "busabase_reviews",
  ]) {
    const [row] =
      await t`select count(*)::int as n,coalesce(string_agg(md5(to_jsonb(r)::text),'' order by md5(to_jsonb(r)::text)),'') as content from ${t(name)} r`;
    summary[name] = { count: row.n, digest: sha(row.content) };
  }
  return summary;
}
async function fetchBytes(Bucket, Key) {
  return Buffer.from(
    await (await s.send(new GetObjectCommand({ Bucket, Key }))).Body.transformToByteArray(),
  );
}
async function list(Bucket) {
  let token;
  const keys = [];
  do {
    const page = await s.send(new ListObjectsV2Command({ Bucket, ContinuationToken: token }));
    for (const item of page.Contents ?? []) keys.push([item.Key, item.ETag, item.Size]);
    token = page.NextContinuationToken;
  } while (token);
  return keys;
}
function checkReferences(manifest, entries) {
  for (const ref of manifest.references)
    assert.ok(
      entries.some((o) => o.key === ref.key && o.hash === ref.hash && o.size === ref.size),
      "Missing or corrupted object reference",
    );
}
async function backup() {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const bucket = s3.pathname.slice(1);
  const objects = [];
  const before = await list(bucket);
  const metadata = await db.begin("isolation level repeatable read read only", async (t) => {
    const [snapshot] = await t`select pg_export_snapshot() id,now() at`;
    execFileSync(
      "pg_dump",
      [
        "--format=custom",
        "--snapshot=" + snapshot.id,
        "--no-owner",
        "--no-acl",
        ...(mode === "drill" ? ["--exclude-schema=perf_*"] : []),
        "--exclude-table-data=public.ont_sessions",
        "--exclude-table-data=public.ont_validation_index",
        "--file=" + dump,
      ],
      { env, windowsHide: true, timeout: 300000 },
    );
    const tables = await inventory(t);
    const references =
      await t`select object_key as key,sha256 as hash,size from ont_assets where state='ready'`;
    const docs = await t`select id from busabase_nodes where type='doc' and deleted_at is null`;
    for (const d of docs) {
      const key = "busabase/nodes/" + d.id + "/doc/doc.md";
      if (!before.some((x) => x[0] === key)) throw Error("Doc has no stored body: " + d.id);
    }
    return { tables, references: [...references], snapshot: snapshot.at, documents: docs.length };
  });
  for (const [key, , size] of before) {
    const body = await fetchBytes(bucket, key);
    assert.equal(body.length, size);
    const hash = sha(body);
    writeFileSync(join(dir, hash), body, { mode: 0o600 });
    objects.push({ key, size, hash });
  }
  assert.deepEqual(
    await list(bucket),
    before,
    "Bucket changed during backup, retry in read-only mode",
  );
  const manifest = { ...metadata, objects, database: sha(readFileSync(dump)) };
  checkReferences(manifest, objects);
  writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest), { mode: 0o600 });
  console.log("Consistent archive", dir, objects.length);
}
async function restore() {
  const started = Date.now();
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  assert.equal(sha(readFileSync(dump)), manifest.database);
  for (const o of manifest.objects) {
    assert.match(o.hash, /^[a-f0-9]{64}$/);
    assert.equal(sha(readFileSync(join(dir, o.hash))), o.hash);
  }
  checkReferences(manifest, manifest.objects);
  const target = "ont_restore_" + suffix,
    Bucket = "ont-restore-" + suffix;
  await db`create database ${db(target)}`;
  await s.send(new CreateBucketCommand({ Bucket }));
  const url = new URL(pg);
  url.pathname = "/" + target;
  const dest = postgres(url.href, { max: 1, onnotice: () => {} });
  try {
    execFileSync(
      "pg_restore",
      [
        "--no-owner",
        "--no-acl",
        "--single-transaction",
        "--exit-on-error",
        "--dbname=" + target,
        dump,
      ],
      { env, windowsHide: true, timeout: 300000 },
    );
    assert.deepEqual(await inventory(dest), manifest.tables);
    assert.equal((await dest`select count(*)::int n from ont_sessions`)[0].n, 0);
    const indexed=(await dest`select to_regclass('public.ont_validation_index') is not null as ready`)[0].ready;
    if(indexed)assert.equal((await dest`select count(*)::int n from ont_validation_index`)[0].n,0);
    await dest`update ont_jobs set state='cancelled',lease=null,lease_until=null where state in ('queued','running')`;
    await dest`update ont_query_runs set status='invalidated' where status in ('planned','executing')`;
    await dest`reindex table ont_models`;
    const entries = [];
    for (const { key: Key, hash, size } of manifest.objects) {
      await s.send(new PutObjectCommand({ Bucket, Key, Body: readFileSync(join(dir, hash)) }));
      const body = await fetchBytes(Bucket, Key);
      assert.equal(sha(body), hash);
      assert.equal(body.length, size);
      entries.push({ key: Key, hash, size });
    }
    checkReferences(manifest, entries);
    if (mode === "drill") {
      assert.ok(manifest.references.length);
      assert.throws(
        () =>
          checkReferences(
            manifest,
            entries.filter((x) => x.key !== manifest.references[0].key),
          ),
        /Missing/,
      );
    }
    const report = {
      target,
      Bucket,
      elapsedMs: Date.now() - started,
      snapshot: manifest.snapshot,
      tables: manifest.tables,
      documents: manifest.documents,
      objects: entries.length,
      assets: manifest.references.length,
      missingBlocked: mode === "drill",
      sessionsRestored: 0,
      validationRowsRestored:indexed?0:undefined,
    };
    writeFileSync(join(output, "restore.json"), JSON.stringify(report, null, 2));
    console.log("PASS restore and SHA-256", target, Bucket, report.elapsedMs, entries.length);
  } finally {
    await dest.end();
  }
}
try {
  if (mode !== "restore") await backup();
  if (mode !== "backup") await restore();
} finally {
  await db.end();
  s.destroy();
}
