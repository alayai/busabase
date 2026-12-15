import assert from "node:assert/strict";

const origin = process.env.ONTOLOGY_TEST_URL || "http://127.0.0.1:15421";
async function call(action, data = {}, ok = true) {
  const r = await fetch(origin + "/api/ontology", {
    method: "POST",
    headers: { "x-ontology": "workbench", "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...data }),
  });
  const result = await r.json();
  if (ok) assert.ok(r.ok, JSON.stringify(result));
  return { body: result, status: r.status };
}
const api = async (path, body) =>
  fetch(origin + "/api/v1" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
assert.equal((await fetch(origin + "/api/ontology", { method: "POST" })).status, 403);
const start = (await call("list")).body;
const source = start.sources.find(
  (s) => s.name === "供应商" && s.fields.length === 2 && s.slug.startsWith("ont-"),
);
assert.ok(source, "run the browser fixture first");
const draft = {
  concepts: [
    {
      id: "cs",
      label: "供方",
      base: source.id,
      mapping: { pcode: source.fields[0].id, pname: source.fields[1].id },
      props: [
        { id: "pcode", label: "代码", kind: "text", key: true, required: true },
        { id: "pname", label: "名称", kind: "text", key: false, required: false },
      ],
    },
  ],
  relations: [],
};
const { id } = (await call("create", { name: "映射校验 " + Date.now(), draft })).body;
const get = async () => (await call("get", { id })).body;
const stale = structuredClone(draft);
stale.concepts[0].mapping.pcode = "removed";
assert.equal((await call("check", { id, draft: stale })).body.issues[0].code, "BINDING_DRIFT");
const saves = await Promise.all([1, 2].map(() => call("save", { id, draft, revision: 1 }, false)));
assert.deepEqual(saves.map((r) => r.status).sort(), [200, 409]);
const { cr } = (await call("submit", { id, revision: 2 })).body;
const results = await Promise.all(
  [1, 2].map(() => call("publish", { id, revision: 2, cr }, false)),
);
const info = await get();
assert.equal(info.history.length, 1);
assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
assert.equal(info.events.length, 1);
assert.equal(info.events[0].cr, cr);
assert.equal(info.live.rows[0].values.pcode, "S01");
console.log(
  "PASS draft conflict, stale mapping, existing Base readback, concurrent publish",
  results.map((r) => r.status),
);
const fields = { [source.fields[0].slug]: "S01", [source.fields[1].slug]: "测试重复项" };
const r = await api("/bases/" + source.id + "/change-requests", {
  fields,
  message: "test duplicate",
  autoMerge: true,
});
const response = await r.text();
console.log("Base duplicate response", r.status, response.slice(0, 180));
assert.equal(r.status, 409);
assert.equal((await get()).live.rows.length, info.live.rows.length);
const bulk = await api("/bases/" + source.id + "/records/bulk-change-request", {
  records: [{ ...fields, [source.fields[0].slug]: "test-new" }, fields],
  message: "test atomic bulk",
  autoMerge: true,
});
console.log("Bulk duplicate response", bulk.status, (await bulk.text()).slice(0, 180));
assert.equal(bulk.status, 409);
assert.equal((await get()).live.rows.length, info.live.rows.length);
await call("archive", { id, revision: info.model.revision });
console.log("PASS strict direct Base and atomic bulk checks");
