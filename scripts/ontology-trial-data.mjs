// T18 fixture. Only create dedicated, clearly marked tables on this local build.
import assert from "node:assert/strict";

const root = process.env.ONTOLOGY_TEST_URL || "http://127.0.0.1:15420";
assert.ok(["http://127.0.0.1:15420", "http://127.0.0.1:15421"].includes(root));
const api = async (path, body) => {
  const r = await fetch(
    root + "/api/v1" + path,
    body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const value = await r.json();
  assert.ok(r.ok, value.error || "Busabase 请求失败");
  return value;
};
const marker = "New Ontology T18 / synthetic / v1";
const catalog = await api("/bases");
async function ensureBase(name, slug, fields) {
  let b = catalog.find((s) => s.slug === slug);
  if (b) {
    assert.equal(b.description, marker, "同名表已被占用，未改写");
    assert.equal(b.name, name);
    for (const f of fields) {
      const old = b.fields.find((x) => x.slug === f.slug);
      assert.equal(old?.type, f.type, "样例字段已变化，请人工核对");
      assert.equal(old?.options?.targetBaseId, f.options?.targetBaseId);
    }
  } else
    b = await api("/bases", {
      name,
      slug,
      fields,
      description: marker,
      visibility: "private",
      autoMerge: true,
    });
  assert.ok(b.id && b.fields);
  return b;
}
const textField = (slug, name) => ({ slug, name, type: "text", required: true });
const link = (slug, name, base) => ({
  slug,
  name,
  type: "relation",
  required: true,
  options: { multiple: false, targetBaseId: base.id },
});
const machines = await ensureBase("设备", "t18-equipment", [
  textField("plant", "厂区"),
  textField("serial", "设备编号"),
  textField("name", "名称"),
]);
const people = await ensureBase("技术员", "t18-technician", [
  textField("code", "编号"),
  textField("name", "名称"),
]);
const jobs = await ensureBase("工单", "t18-work-order", [
  textField("number", "工单号"),
  textField("status", "状态"),
  { slug: "minutes", name: "停机分钟", type: "number" },
  link("equipment", "报修设备", machines),
  link("technician", "处理人", people),
]);
async function ensureRows(base, key, items) {
  const read = async () => {
    const result = await api("/records?baseId=" + encodeURIComponent(base.id));
    assert.ok(!result.nextCursor, "试用数据超出范围，已停止");
    return result.records;
  };
  const values = await read();
  const ids = [];
  for (const fields of items) {
    const matches = values.filter((r) => key.every((k) => r.headCommit.payload[k] === fields[k]));
    assert.ok(matches.length <= 1, "试用表有重复键");
    if (!matches.length) {
      const row = await api("/bases/" + base.id + "/change-requests", {
        fields,
        autoMerge: true,
        message: "T18 设备维保模拟数据",
        idempotencyKey: "t18-v1-" + key.map((k) => fields[k]).join("-"),
      });
      assert.ok(row.materialized);
    }
  }
  const live = await read();
  for (const fields of items) {
    const row = live.find((r) => key.every((k) => r.headCommit.payload[k] === fields[k]));
    assert.ok(row);
    for (const [k, v] of Object.entries(fields))
      assert.equal(row.headCommit.payload[k], v, "样例数据已被编辑，保留现有数据");
    ids.push(row.id);
  }
  console.log(base.slug, ids.length, "条已核对");
  return ids;
}
const [a, b] = await ensureRows(
  machines,
  ["plant", "serial"],
  ["A", "B"].map((plant) => ({ plant, serial: "001", name: "空压机" })),
);
const [u, v] = await ensureRows(
  people,
  ["code"],
  [
    { code: "U1", name: "小林" },
    { code: "U2", name: "小周" },
  ],
);
await ensureRows(
  jobs,
  ["number"],
  [
    { number: "W1", status: "已关闭", minutes: 15, equipment: a, technician: u },
    { number: "W2", status: "处理中", minutes: 30, equipment: a, technician: u },
    { number: "W3", status: "已关闭", minutes: 20, equipment: b, technician: v },
  ],
);
console.log("T18 试用来源就绪，建模、发布与试用记录均由参与者完成。");
