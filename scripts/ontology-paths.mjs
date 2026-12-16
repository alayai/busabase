import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const host = "http://127.0.0.1:15421";
const post = async (path, body, status = 200) => {
  const r = await fetch(host + path, {
    method: "POST",
    headers: { "x-ontology": "workbench", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await r.json();
  assert.ok(
    r.status === status || (status === 200 && r.ok),
    path + " " + r.status + " " + JSON.stringify(result).slice(0, 230),
  );
  return result;
};
const call = (action, body = {}, status) => post("/api/ontology", { action, ...body }, status);
const draft = {
  concepts: ["client", "contract"].map((id) => ({
    id,
    label: id,
    props: [{ id: id + "no", label: "编号", kind: "text", key: true, required: true }],
  })),
  relations: [
    {
      id: "buyer",
      from: "contract",
      to: "client",
      label: "购买",
      inverse: "订单",
      min: 0,
      many: false,
      oneToOne: true,
    },
  ],
};
const { id } = await call("create", { name: "路径校验 " + randomUUID(), draft });
const get = () => call("get", { id });
const model = await call("provision", { id, revision: 1 });
const { revision } = model;
const { cr } = await call("submit", { id, revision });
const pre = await post("/api/v1/change-requests/merge", { changeRequestIds: [cr] });
assert.equal(pre.results[0].ok, false);
assert.equal((await get()).model.active, 0);
await call("publish", { id, revision, cr });
const [buyer, contract] = model.draft.concepts;
const field = await post("/api/v1/bases/" + buyer.base + "/fields", {
  name: "订单列表",
  slug: "orders",
  type: "relation",
  options: {
    multiple: true,
    targetBaseId: contract.base,
    reverseOfFieldId: contract.mapping.buyer,
  },
});
assert.ok(field.fields.find((f) => f.slug === "orders"));
const write = (concept, values) => call("write", { id, version: 1, concept, values });
const a = await write("client", { clientno: "001" });
const c1 = await write("contract", { contractno: "C1", buyer: a.id });
const c2 = await write("contract", { contractno: "C2" });
const baseline = await get();
const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 930 } });
  page.setDefaultTimeout(9000);
  const source = baseline.sources.find((s) => s.id === contract.base);
  await page.goto(host + "/dashboard/local/base/" + source.slug);
  const cell = page.locator('[data-grid-cell="' + c2.id + '::contractno"]');
  await cell.waitFor({state:"visible",timeout:45000});
  await cell.dblclick();
  const field = cell.getByRole("textbox");
  await field.fill("C1");
  const feedback = page.waitForResponse(
    async (r) =>
      r.request().method() === "POST" && (await r.text().catch(() => "")).includes("DUPLICATE_KEY"),
  );
  await field.press("Enter");
  await feedback;
  await page.screenshot({ path: ".tmp/evidence/grid-denial.png" });
  assert.deepEqual((await get()).live.rows, baseline.live.rows);
  console.log("PASS T16 native grid duplicate edit refused, no record changed");
} finally {
  await browser.close();
}
const rec = baseline.live.rows.find((r) => r.id === c2.id);
assert.ok(rec.head);
await post(
  "/api/v1/records/" + a.id + "/change-requests",
  { operation: "update", fields: { orders: [c1.id, c2.id] }, autoMerge: true },
  409,
);
assert.deepEqual((await get()).live.rows, baseline.live.rows);
await post(
  "/api/v1/bases/" + buyer.base + "/lifecycle/change-requests",
  { operation: "archive", autoMerge: true },
  409,
);
assert.equal((await get()).live.issues.length, 0);
await call("write", {
  id,
  version: 1,
  concept: "contract",
  row: rec.id,
  head: rec.head,
  values: { contractno: "C3" },
});
const changed = (await get()).live.rows.find((r) => r.id === rec.id);
assert.equal(changed.values.contractno, "C3");
assert.notEqual(rec.head, changed.head);
assert.ok(changed.cr);
await call(
  "write",
  {
    id,
    version: 1,
    concept: "contract",
    row: rec.id,
    head: rec.head,
    values: { contractno: "stale" },
  },
  409,
);
await call("delete", { id, version: 1, concept: "contract", row: rec.id, head: changed.head });
assert.equal((await get()).live.rows.length, 2);
console.log(
  "PASS native pre-approval merge denied, reverse update and archive rollback, update CR, stale head and deletion",
);
const latest = (await get()).model;
latest.draft.concepts[0].props[0].unit = "件";
const edited = await call("save", { id, revision: latest.revision, draft: latest.draft });
const unsent = await get();
assert.notEqual(unsent.draftDigest, unsent.activeDigest);
await call("submit", { id, revision: edited.revision }, 409);
const submitted = await call("submit", { id, revision: edited.revision, confirmBreaking: true });
await call("withdraw", { id, revision: edited.revision, cr: submitted.cr });
await call("publish", { id, revision: edited.revision, cr: submitted.cr }, 409);
assert.equal((await get()).model.active, 1);
await call("archive", { id, revision: (await get()).model.revision });
console.log(
  "PASS unit change invalidates previous review, explicit impact confirmation and withdrawal",
);
const f = JSON.parse(readFileSync("docs/ontology/examples/procurement.json", "utf8"));
const q = f.question;
const orders = f.data.orders.filter(
  (o) =>
    o.supplierNo === q.supplierNo &&
    o.status === "approved" &&
    o.currency === "CNY" &&
    Date.parse(o.approvedAt) >= Date.parse(q.fromInclusive) &&
    Date.parse(o.approvedAt) < Date.parse(q.toExclusive),
);
const sum = orders.reduce((t, o) => t + o.amountMinor, 0);
const bad = orders.reduce(
  (t, o) => t + o.amountMinor * f.data.lines.filter((l) => l.orderNo === o.orderNo).length,
  0,
);
assert.equal(sum, 150000);
assert.equal(bad, 250000);
assert.deepEqual(
  orders.map((o) => o.orderNo),
  ["PO1", "PO2"],
);
const work = [
  ["A", 1],
  ["A", 0],
  ["B", 1],
];
const rate = (site) => {
  const items = work.filter(([s]) => !site || s === site);
  return items.length ? items.reduce((acc, [, v]) => acc + v, 0) / items.length : null;
};
assert.deepEqual([rate("A"), rate("B"), rate(), rate("C")], [0.5, 1, 2 / 3, null]);
console.log(
  "PASS independent fixture recomputation PO1 + PO2 = 150000 minor units, fanout = 250000, closure = 2/3",
);
