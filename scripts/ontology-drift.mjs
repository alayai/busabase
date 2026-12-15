import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const host = "http://127.0.0.1:15421";
const path = ".tmp/qa-snapshot.json";
async function invoke(url, body, expected = 200) {
  const r = await fetch(
    host + url,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-ontology": "workbench" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const data = await r.json();
  assert.ok(
    r.status === expected || (expected === 200 && r.ok),
    url + " " + r.status + " " + JSON.stringify(data).slice(0, 300),
  );
  return data;
}
const call = (action, fields = {}, code) => invoke("/api/ontology", { action, ...fields }, code);
const api = (url, body) => invoke("/api/v1" + url, body);
async function snapshot({ docId, id, asset }) {
  const { history, live, events } = await call("get", { id });
  const { data } = await call("download", { id, asset });
  const doc = await api("/nodes/" + docId);
  assert.ok(JSON.stringify(doc).includes("文档回读"));
  return { docId, id, asset, data, events, history, live };
}
if (process.argv.includes("--verify")) {
  const original = JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual(await snapshot(original), original);
  console.log(
    "PASS PostgreSQL snapshots, native Doc, row heads, outbox and RustFS bytes survived restart",
  );
  process.exit(0);
}
const suffix = randomUUID();
const doc = await api("/docs", {
  name: "原生文档",
  slug: "doc-" + suffix,
  body: "文档回读 " + suffix,
  autoMerge: true,
});
const docId = doc.node.id;
const base = await api("/bases", {
  name: "监测来源",
  slug: "watch-" + suffix,
  fields: [
    { name: "标识", slug: "code", type: "text" },
    { name: "备注", slug: "note", type: "text" },
  ],
  autoMerge: true,
});
const [code, note] = base.fields;
const cr = (fields) => api("/bases/" + base.id + "/change-requests", { fields, autoMerge: true });
const field = (operation, fieldId, params) =>
  api("/bases/" + base.id + "/fields/change-requests", {
    operation,
    fieldId,
    ...params,
    autoMerge: true,
  });
const draft = {
  concepts: [
    {
      id: "obj",
      label: "资产",
      base: base.id,
      mapping: { code: code.id, note: note.id },
      props: [
        { id: "code", label: "编码", key: true, required: true, kind: "text" },
        { id: "note", label: "备注", key: false, required: false, kind: "text" },
      ],
    },
  ],
  relations: [],
};
const { id } = await call("create", { name: "现有表兼容性 " + suffix, draft });
const get = () => call("get", { id });
await cr({ code: "0001", note: "100" });
const { cr: pending } = await call("submit", { id, revision: 1 });
await call("publish", { id, revision: 1, cr: pending });
assert.equal((await get()).live.rows[0].values.note, "100");
await field("update", note.id, { patch: { name: "新的备注名" } });
assert.equal((await get()).live.issues.length, 0);
await field("convert", note.id, { newType: "number" });
assert.equal((await get()).live.issues[0].code, "BINDING_DRIFT");
await field("convert", note.id, { newType: "text" });
await field("delete", note.id);
const replacement = await api("/bases/" + base.id + "/fields", {
  name: "备注",
  slug: "note",
  type: "text",
});
const same = replacement.fields.find((f) => f.slug === "note");
assert.notEqual(same.id, note.id);
assert.equal((await get()).live.issues[0].code, "BINDING_DRIFT");
await field("delete", same.id);
await field("restore", note.id);
assert.equal((await get()).live.issues.length, 0);
console.log("PASS T15 rename, type conversion, same-slug recreation, restore by field id");
await cr({ code: "0001", note: "duplicate" });
await cr({ note: "blank" });
const invalid = await get();
assert.ok(invalid.live.issues.some((e) => e.code === "DUPLICATE_KEY"));
assert.ok(invalid.live.issues.some((e) => e.code === "VALUE"));
await call("submit", { id, revision: invalid.model.revision }, 409);
console.log(
  "PASS T13/T16 existing Base monitor warns about duplicate and blank keys, publication rejected",
);
const { id: asset } = await call("file", {
  id,
  name: "取件验证.txt",
  data: Buffer.from(suffix).toString("base64"),
});
writeFileSync(path, JSON.stringify(await snapshot({ id, docId, asset })));
console.log("PASS T01 native document + physical record heads + attachment readback");
