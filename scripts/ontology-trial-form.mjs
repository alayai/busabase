// Synthetic form-only tests run in temporary browser contexts, without creating any human evidence.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const browser = await chromium.launch({ channel: "msedge" });
const url = pathToFileURL("docs/ontology/TRIAL.html").href;
async function open() {
  const p = await browser.newPage();
  p.setDefaultTimeout(5000);
  p.on("dialog", (d) => d.accept());
  await p.goto(url);
  return p;
}
async function get(p) {
  const [d] = await Promise.all([p.waitForEvent("download"), p.locator("#export").click()]);
  return JSON.parse(readFileSync(await d.path(), "utf8"));
}
async function fake(i) {
  const p = await open();
  const panel = p.locator("#t" + i);
  await panel.getByPlaceholder("请勿填写真实姓名").fill("synthetic-test-" + i);
  await panel.locator(".start").click();
  await panel.locator(".help").click();
  for (const b of await panel.getByRole("checkbox").all()) await b.check();
  await panel.locator(".finish").click();
  await p.reload();
  assert.equal(await panel.locator("b").innerText(), "求助 1 次");
  assert.equal(await p.locator("#restarted").isDisabled(), true);
  const result = await get(p);
  await p.close();
  return result;
}
const add = async (p, ...records) => {
  const waiting = p.waitForEvent("load");
  await p.locator("#import").setInputFiles(
    records.map((x, i) => ({
      name: "dummy-" + i + ".json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(x)),
    })),
  );
  await waiting;
};
try {
  const a = await fake(0),
    b = await fake(1),
    p = await open();
  await add(p, a, b);
  assert.ok((await p.locator("#status").innerText()).includes("未标记通过"));
  assert.deepEqual((await get(p)).runs, [a.runs[0], b.runs[1]]);
  const conflict = structuredClone(a);
  conflict.runs[0].actor = "other";
  await p.locator("#import").setInputFiles({
    name: "conflict.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(conflict)),
  });
  await p.getByText("已有本地记录", { exact: false }).waitFor();
  assert.equal((await get(p)).runs[0].actor, a.runs[0].actor);
  await p.locator("#import").setInputFiles({
    name: "malformed.json",
    mimeType: "application/json",
    buffer: Buffer.from("{}"),
  });
  await p.getByText("不是本页导出的试用记录", { exact: false }).waitFor();
  await p.locator("#notes").fill("synthetic");
  await p.locator("#restarted").check();
  await p.getByText("待业务负责人核实", { exact: false }).waitFor();
  for (const negative of ["same", "timeout", "incomplete"]) {
    const bad = structuredClone(b),
      r = bad.runs[1];
    if (negative === "same") r.actor = a.runs[0].actor.toUpperCase();
    if (negative === "timeout") r.start = r.end - 1800001;
    if (negative === "incomplete") r.steps[2] = false;
    const t = await open();
    await add(t, a, bad);
    await t.locator("#notes").fill("synthetic");
    await t.locator("#restarted").check();
    assert.ok((await t.locator("#status").innerText()).includes("未标记通过"));
    await t.close();
  }
  console.log(
    "PASS synthetic timer form only: reload, independent exports, merge without overwrite, invalid format, same actor, time limit, incomplete task",
  );
} finally {
  await browser.close();
}
