import assert from "node:assert/strict";

const url = (process.env.ONTOLOGY_TEST_URL || "http://127.0.0.1:15421") + "/api/ontology";
async function call(action, params = {}, error = false) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "x-ontology": "workbench", "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...params }),
  });
  const d = await r.json();
  console.log(action, r.status, d.error ?? "");
  if (error) {
    assert.equal(r.status, 409);
    return;
  }
  assert.ok(r.ok, JSON.stringify(d));
  return d;
}
const draft = {
  concepts: [
    {
      id: "equipment",
      label: "设备",
      props: [{ id: "serial", label: "编号", kind: "text", key: true, required: true }],
    },
    {
      id: "ticket",
      label: "工单",
      props: [{ id: "code", label: "编号", kind: "text", key: true, required: true }],
    },
  ],
  relations: [
    {
      id: "belongs",
      from: "ticket",
      to: "equipment",
      label: "所属设备",
      inverse: "工单",
      min: 1,
      many: false,
    },
  ],
};
const { id } = await call("create", { name: "自动验证 " + Date.now(), draft });
const get = () => call("get", { id });
const { model } = await get();
console.log(id, model.revision);
await call("save", { id, draft, revision: 0 }, true);
const { revision } = await call("provision", { id, revision: 1 });
const { cr } = await call("submit", { id, revision });
assert.equal((await call("submit", { id, revision })).cr, cr);
await call("save", { id, draft, revision }, true);
await call("publish", { id, revision, cr });
const live = (await get()).history[0];
assert.equal(live.version, 1);
const eq = await call("write", {
  id,
  version: 1,
  concept: "equipment",
  values: { serial: "A-001" },
});
assert.ok(eq.materialized);
const order = await call("write", {
  id,
  version: 1,
  concept: "ticket",
  values: { code: "W1", belongs: eq.id },
});
await call(
  "write",
  { id, version: 1, concept: "ticket", values: { code: "W1", belongs: eq.id } },
  true,
);
assert.ok(order.materialized);
const state = await get();
assert.equal(state.live.rows.length, 2);
assert.equal(state.live.issues.length, 0);
await call(
  "delete",
  { id, version: 1, concept: "equipment", row: eq.id, head: eq.headCommitId },
  true,
);
const data = Buffer.from("RustFS 测试").toString("base64");
const asset = await call("file", { id, name: "附件.txt", data });
assert.equal((await call("download", { id, asset: asset.id })).data, data);
const m = state.model;
m.draft.concepts[0].label = "生产设备";
const v2 = await call("save", { id, draft: m.draft, revision: m.revision });
const q = await call("submit", { id, revision: v2.revision });
await call("withdraw", { id, revision: v2.revision, cr: q.cr });
const submit = async (revision) => {
  const { cr } = await call("submit", { id, revision });
  await call("publish", { id, revision, cr });
};
await submit((await get()).model.revision);
const restore = await call("restore", { id, revision: (await get()).model.revision, version: 1 });
await submit(restore.revision);
const f = await get();
assert.equal(f.history[0].version, 3);
assert.equal(f.history[0].restoredFrom, 1);
assert.equal(f.history[0].digest, live.digest);
assert.equal(f.live.rows.length, 2);
await call("archive", { id, revision: f.model.revision });
await call("get", { id }, true);
console.log("PASS", id);
