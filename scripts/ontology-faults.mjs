// Only the isolated QA database and bucket receive temporary fault triggers.

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import postgres from "postgres";

const cfg = new URL(process.env.PG_DATABASE_URL);
assert.equal(cfg.host, "127.0.0.1:15432");
assert.equal(cfg.pathname, "/ontology_test_mvp");
assert.equal(new URL(process.env.STORAGE_URL).pathname, "/ontology-mvp-test");
const sql = postgres(cfg.href, { max: 1, onnotice: () => {} });
const stamp = "qa_" + randomUUID().replaceAll("-", "");
async function call(action, fields = {}, expectError = false, port = 15421) {
  const r = await fetch("http://127.0.0.1:" + port + "/api/ontology", {
    method: "POST",
    headers: { "content-type": "application/json", "x-ontology": "workbench" },
    body: JSON.stringify({ action, ...fields }),
  });
  const body = await r.json();
  assert.equal(
    r.ok,
    !expectError,
    action + " " + r.status + " " + JSON.stringify(body).slice(0, 120),
  );
  return body;
}
async function inject(table, action, condition, attempt) {
  assert.match(table, /^(ont_models|ont_assets|ont_versions|busabase_base_fields)$/);
  const trigger = sql(stamp),
    fn = sql(stamp + "_raise");
  await sql`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Expected ontology test interruption'; END $$`;
  try {
    await sql`CREATE TRIGGER ${trigger} ${sql.unsafe(action)} ON ${sql(table)} FOR EACH ROW WHEN (${condition}) EXECUTE FUNCTION ${fn}()`;
    await attempt();
  } finally {
    await sql`DROP TRIGGER IF EXISTS ${trigger} ON ${sql(table)}`;
    await sql`DROP FUNCTION IF EXISTS ${fn}()`;
  }
}
try {
  const draft = {
    concepts: ["one", "two"].map((id) => ({
      id,
      label: "验证" + id,
      props: [{ id: "code" + id, label: "业务键", kind: "text", key: true, required: true }],
    })),
    relations: [
      { id: "belong", from: "one", to: "two", label: "归属", inverse: "包含", min: 0, many: false },
    ],
  };
  const [{ count }] = await sql`select count(*) from busabase_nodes where type='ontology'`;
  await inject("ont_models", "BEFORE INSERT", sql`NEW.space_id='local'`, () =>
    call("create", { name: stamp, draft }, true),
  );
  assert.equal(
    (await sql`select count(*) from busabase_nodes where type='ontology'`)[0].count,
    count,
  );
  console.log("PASS T03 transactional create rollback");
  const { id, namespace } = await call("create", { name: stamp, draft });
  const get = () => call("get", { id });
  assert.ok((await sql`select 1 from ont_models where id=${id}`).length);
  await inject("busabase_base_fields", "BEFORE INSERT", sql`NEW.slug='belong'`, () =>
    call("provision", { id, revision: 1 }, true),
  );
  const before = (await get()).sources.filter((s) => s.slug.includes(namespace));
  assert.equal(before.length, 2);
  const provisioned = await call("provision", { id, revision: 1 });
  assert.deepEqual(
    provisioned.draft.concepts.map((c) => c.base).sort(),
    before.map((s) => s.id).sort(),
  );
  assert.equal((await get()).sources.filter((s) => s.slug.includes(namespace)).length, 2);
  console.log("PASS T14 pause before adding relation and reuse both generated Bases");
  const { revision } = provisioned;
  const { cr } = await call("submit", { id, revision });
  for (const [table, action] of [
    ["ont_versions", "BEFORE INSERT"],
    ["ont_models", "AFTER UPDATE"],
  ]) {
    await inject(
      table,
      action,
      table === "ont_versions" ? sql`NEW.version=1` : sql`NEW.active=1`,
      () => call("publish", { id, revision, cr }, true),
    );
    const state = await get();
    assert.equal(state.model.active, 0);
    assert.equal(state.history.length, 0);
    assert.equal(state.events.length, 0);
    assert.equal(state.pending.id, cr);
    assert.equal(state.checks.filter((c) => c.kind === "publication").length, 0);
  }
  await call("publish", { id, revision, cr });
  const state = await get();
  assert.equal(state.history.length, 1);
  assert.equal(state.events.length, 1);
  assert.equal(state.events[0].receipt, state.checks.find((c) => c.kind === "publication").id);
  console.log("PASS T10 rollback before version and after pointer, exactly one event on retry");
  const data = Buffer.from(randomUUID()).toString("base64");
  const file = { id, name: "恢复校验.txt", data };
  await inject("ont_assets", "BEFORE UPDATE", sql`NEW.state='ready'`, () =>
    call("file", file, true),
  );
  const [entry] = (await get()).assets;
  assert.equal(entry.state, "pending");
  await call("download", { id, asset: entry.id }, true);
  await call("reconcile", { id, asset: entry.id });
  assert.equal((await call("file", file)).id, entry.id);
  assert.equal((await get()).assets.length, 1);
  assert.equal((await call("download", { id, asset: entry.id })).data, data);
  console.log("PASS T44 RustFS object persisted before DB failure, readback, replay");
  if (process.env.TEST_OUTAGE === "1") {
    const offline = { ...file, data: Buffer.from(randomUUID()).toString("base64") };
    await call("file", offline, true, 15422);
    assert.equal((await call("get", { id }, false, 15422)).model.active, 1);
    const pending = (await get()).assets.find((a) => a.state === "pending");
    assert.ok(pending);
    assert.equal((await call("file", offline)).id, pending.id);
    assert.equal((await call("download", { id, asset: pending.id })).data, offline.data);
    console.log("PASS T44 unreachable RustFS endpoint, PostgreSQL available and retry succeeds");
  }
  // Abort a real S3 PUT after receiving the start of its request body. The QA
  // child on 15422 uses only this loopback endpoint, never the daily bucket.
  if (process.env.TEST_OUTAGE === "1") {
    let interrupted = 0;
    const breakPut = createServer((req, res) => {
      if (req.method === "PUT" && req.url.startsWith("/ontology-mvp-test/spaces/")) {
        req.once("data", (part) => {
          if (part.length > 0) interrupted++;
          req.destroy();
        });
      } else {
        res.writeHead(200);
        res.end();
      }
    });
    breakPut.listen(19998, "127.0.0.1");
    await once(breakPut, "listening");
    const upload = { id, name: "中断重试.bin", data: randomBytes(512 * 1024).toString("base64") };
    try {
      await call("file", upload, true, 15422);
    } finally {
      breakPut.closeAllConnections();
      await new Promise((resolve) => breakPut.close(resolve));
    }
    assert.ok(interrupted > 0);
    const interruptedAsset = (await get()).assets.find((a) => a.name === upload.name);
    assert.equal(interruptedAsset.state, "pending");
    await call("download", { id, asset: interruptedAsset.id }, true);
    assert.equal((await call("file", upload)).id, interruptedAsset.id);
    assert.equal((await call("download", { id, asset: interruptedAsset.id })).data, upload.data);
    console.log("PASS T44 S3 PUT interrupted mid-body, pending asset reused after retry");
  }

  // Drop the browser-facing response only after the app has committed and
  // sent its successful reply. The original caller receives no asset id.
  const replyFile = {
    id,
    name: "未收到回执.txt",
    data: Buffer.from(randomUUID()).toString("base64"),
  };
  let serverResult;
  const dropReply = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const r = await fetch("http://127.0.0.1:15421/api/ontology", {
        method: "POST",
        headers: { "content-type": "application/json", "x-ontology": "workbench" },
        body: Buffer.concat(chunks),
      });
      serverResult = await r.json();
    } finally {
      res.destroy();
    }
  });
  dropReply.listen(0, "127.0.0.1");
  await once(dropReply, "listening");
  try {
    await assert.rejects(call("file", replyFile, false, dropReply.address().port), /fetch failed/);
  } finally {
    await new Promise((resolve) => dropReply.close(resolve));
  }
  assert.ok(serverResult?.id);
  assert.equal((await call("file", replyFile)).id, serverResult.id);
  assert.equal((await get()).assets.filter((a) => a.name === replyFile.name).length, 1);
  assert.equal((await call("download", { id, asset: serverResult.id })).data, replyFile.data);
  console.log("PASS T44 committed attachment response dropped, retry returned the original id");
  const attachment = { id: entry.id, name: entry.name, sha: entry.sha };
  const withFile = { ...state.model.draft, attachments: [attachment] };
  const verifyBad = async (ref) => {
    const result = await call("check", { id, draft: { ...withFile, attachments: [ref] } });
    assert.ok(result.issues.some((i) => i.code === "ASSET_NOT_READY"));
  };
  await verifyBad({ ...attachment, sha: "0".repeat(64) });
  await verifyBad({ ...attachment, id: "not-an-asset" });
  const other = await call("create", { name: stamp + "-other", draft });
  const outOfScope = await call("check", {
    id: other.id,
    draft: { ...draft, attachments: [attachment] },
  });
  assert.ok(outOfScope.issues.some((i) => i.code === "ASSET_NOT_READY"));
  await call("archive", { id: other.id, revision: 1 });
  const fileDraft = await call("save", { id, revision: state.model.revision, draft: withFile });
  const submitFile = () => call("submit", { id, revision: fileDraft.revision });
  const fileCr = await submitFile();
  const publishFile = (error) =>
    call("publish", { id, revision: fileDraft.revision, cr: fileCr.cr }, error);
  try {
    await sql`update ont_assets set state='pending' where id=${entry.id} and model_id=${id}`;
    await verifyBad(attachment);
    const refused = await publishFile(true);
    assert.match(refused.error, /附件未就绪/);
    assert.equal((await get()).history.length, 1);
  } finally {
    await call("reconcile", { id, asset: entry.id });
  }
  await publishFile(false);
  const withVersion = await get();
  assert.deepEqual(withVersion.history[0].body.attachments, [attachment]);
  const detached = await call("save", {
    id,
    revision: withVersion.model.revision,
    draft: { ...withFile, attachments: [] },
  });
  const detachedCr = await call("submit", {
    id,
    revision: detached.revision,
    confirmBreaking: true,
  });
  await call("publish", { id, revision: detached.revision, cr: detachedCr.cr });
  const restored = await call("restore", {
    id,
    revision: (await get()).model.revision,
    version: 2,
  });
  assert.deepEqual(restored.draft.attachments, [attachment]);
  const restoredCr = await call("submit", { id, revision: restored.revision });
  await call("publish", { id, revision: restored.revision, cr: restoredCr.cr });
  const after = await get();
  assert.equal(after.history[0].digest, withVersion.history[0].digest);
  assert.equal((await call("download", { id, asset: entry.id })).data, data);
  console.log(
    "PASS versioned file, wrong model/hash, pending at merge blocked, retry, detach and restore",
  );
  await call("archive", { id, revision: after.model.revision });
  await call("unarchive", { id, revision: after.model.revision + 1 });
  assert.equal((await get()).history.length, 4);
  await call("archive", { id, revision: after.model.revision + 2 });
  console.log("PASS T04 archive and restore");
} finally {
  await sql.end();
}
