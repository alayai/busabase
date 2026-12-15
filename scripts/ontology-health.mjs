import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import postgres from "postgres";

const url = new URL(process.env.STORAGE_URL),
  pg = new URL(process.env.PG_DATABASE_URL);
if (process.argv.includes("--verify-alert")) {
  assert.equal(pg.host, "127.0.0.1:15432");
  assert.equal(url.host, "127.0.0.1:19000");
  pg.pathname = "/ontology_test_mvp";
  url.pathname = "/ontology-mvp-test";
}
assert.equal(url.protocol, "s3:");
assert.match(pg.protocol, /^postgres(ql)?:$/);
const db = postgres(pg.href, {
  max: 1,
  connect_timeout: 5,
  idle_timeout: 3,
  prepare: false,
  onnotice: () => {},
});
const s3 = new S3Client({
  endpoint: (url.searchParams.get("ssl") === "false" ? "http://" : "https://") + url.host,
  region: url.searchParams.get("region") || "us-east-1",
  credentials: {
    accessKeyId: decodeURIComponent(url.username),
    secretAccessKey: decodeURIComponent(url.password),
  },
  forcePathStyle: true,
  maxAttempts: 1,
});
async function checkStatus(db) {
  const migration = JSON.parse(
    readFileSync("apps/busabase/src/db/migrations/meta/_journal.json", "utf8"),
  ).entries.find((x) => x.tag === "0053_ontology_checks");
  assert.ok(migration?.when);
  // This is the recorded migration timestamp, not a reconstructed publication receipt.
  const cutoff = new Date(migration.when);
  const [legacy] =
    await db`select count(*)::int as reviewed_before_outbox from ont_versions v where v.created_at<${cutoff} and not exists(select 1 from ont_outbox o where o.cr_id=v.cr_id) and exists(select 1 from busabase_reviews r where r.space_id=v.space_id and r.change_request_id=v.cr_id and r.verdict='approved' and r.reviewer_id=v.reviewer)`;
  const [status] =
    await db`select count(*) filter(where state='running' and lease_until<now())::int as expired_leases,
 count(*) filter(where state='failed')::int as failed_jobs, (select count(*)::int from ont_assets where state='pending' and created_at<now()-interval '1 hour') as pending_assets,
 (select count(*)::int from ont_versions v where not exists(select 1 from ont_outbox o join ont_checks c on c.id=o.receipt_id and c.space_id=v.space_id and c.model_id=v.model_id and c.digest=v.digest where o.cr_id=v.cr_id and o.space_id=v.space_id and o.model_id=v.model_id and o.version=v.version))-${legacy.reviewed_before_outbox}::int as missing_events,
 (select count(*)::int from ont_models m where m.active>0 and not exists(select 1 from ont_versions v where v.model_id=m.id and v.space_id=m.space_id and v.version=m.active)) as missing_versions,
 (select count(*)::int from ont_audit where decision='deny' and created_at>=now()-interval '5 minutes') as recent_denials from ont_jobs`;
  return { legacy, status };
}
let step = "database";
try {
  const { legacy, status } = await checkStatus(db);
  if (process.argv.includes("--verify-alert")) {
    assert.equal(pg.host, "127.0.0.1:15432");
    assert.equal(pg.pathname, "/ontology_test_mvp");
    const simulated = await db.begin(async (tx) => {
      await tx`create temporary table ont_versions (like public.ont_versions) on commit drop`;
      await tx`create temporary table ont_outbox (like public.ont_outbox) on commit drop`;
      await tx`insert into ont_versions select * from public.ont_versions where created_at > to_timestamp(1797261021.326) order by created_at desc limit 1`;
      const { status: missing } = await checkStatus(tx);
      assert.equal(missing.missing_events, 1);
      await tx`insert into ont_outbox select o.* from public.ont_outbox o join ont_versions v on v.cr_id=o.cr_id`;
      const { status: repaired } = await checkStatus(tx);
      assert.equal(repaired.missing_events, 0);
      return { missing: missing.missing_events, repaired: repaired.missing_events };
    });
    console.log("PASS temporary event alert", simulated);
    mkdirSync(".tmp/evidence/release", { recursive: true });
    writeFileSync(
      ".tmp/evidence/release/health.json",
      JSON.stringify(
        {
          build: readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim(),
          at: new Date(),
          simulated,
          legacy,
          status,
        },
        null,
        2,
      ),
    );
  }
  step = "object-store";
  await s3.send(new HeadBucketCommand({ Bucket: url.pathname.slice(1) }), {
    abortSignal: AbortSignal.timeout(8000),
  });
  const alerts = Object.keys(status).filter((k) => status[k] > (k === "recent_denials" ? 20 : 0));
  if (process.env.ONTOLOGY_HEALTH_ORIGIN) {
    step = "web";
    const origin = new URL(process.env.ONTOLOGY_HEALTH_ORIGIN);
    const r = await fetch(new URL("/api/ontology/auth?me=1", origin), {
      signal: AbortSignal.timeout(8000),
      redirect: "error",
    });
    const info = await r.json();
    assert.ok(
      r.ok && (process.env.ONTOLOGY_TEAM === "1" ? info.login === true : info.local === true),
    );
  }
  console.log(
    JSON.stringify({
      at: new Date(),
      database: "ready",
      rustfs: "ready",
      web: process.env.ONTOLOGY_HEALTH_ORIGIN ? "ready" : "unchecked",
      status,
      legacy,
      alerts,
    }),
  );
  if (alerts.length) process.exitCode = 2;
} catch {
  console.error(JSON.stringify({ at: new Date(), failed: step }));
  process.exitCode = 1;
} finally {
  await db.end({ timeout: 2 });
  s3.destroy();
}
