import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const host = "http://127.0.0.1:15421";
const folder = ".tmp/evidence";
mkdirSync(folder, { recursive: true });
const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 930 },
  ...(process.env.ONTOLOGY_QA_VIDEO==="0"?{}:{recordVideo: { dir: folder + "/video" }}),
});
const p = await ctx.newPage();
const errors = [];
ctx.on("page", (pg) => pg.on("pageerror", (e) => errors.push(e.message)));
p.on("pageerror", (e) => errors.push(e.message));
p.on("dialog", (d) => d.accept("复核退回"));
const button = (s, page = p) => page.getByRole("button", { name: s, exact: true }).first();
const click = (s, page = p) => button(s, page).click();
const wait = (s, page = p) => page.getByText(s, { exact: false }).first().waitFor();
const snap = async (s, page = p) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: folder + "/" + s + ".png" });
};
const field = (name, page = p) => page.getByLabel(name, { exact: true }).first();
const api = async (action, body = {}) => {
  const r = await ctx.request.post(host + "/api/ontology", {
    headers: { "x-ontology": "workbench" },
    data: { action, ...body },
  });
  assert.ok(r.ok(), await r.text());
  return r.json();
};
const create = async (t, name) => {
  await p.goto(host + "/ontology");
  await p.getByPlaceholder("例如，供应链管理").fill(name);
  await p.locator(".choose").filter({ hasText: t }).click();
};
const clock = Date.now();
ctx.setDefaultTimeout(45000);
try {
  await create("空白", "空白建模 " + clock);
  await click("创建本体");
  await click("添加第一个对象");
  await field("对象名称").fill("客户");
  await button("添加对象").press("Enter");
  await field("对象名称").fill("合同");
  await click("添加属性");
  await field("属性名 3").fill("金额");
  await field("类型 3").selectOption("number");
  await click("添加指标");
  await click("添加对象");
  await field("对象名称").fill("付款");
  await click("添加关系");
  await field("关系名称").fill("签署");
  await field("反向关系").fill("客户方");
  await click("撤销");
  await click("重做");
  await p.waitForTimeout(450);
  const from = p.locator(".react-flow__node").nth(2).locator(".react-flow__handle.source");
  const to = p.locator(".react-flow__node").nth(1).locator(".react-flow__handle.target");
  await from.dragTo(to);
  await p.waitForFunction(() => document.querySelectorAll(".react-flow__edge").length === 2);
  await field("关系名称").fill("用于");
  const title = p.locator(".on-node-title").first();
  const box = await title.boundingBox();
  await p.mouse.move(box.x + 23, box.y + 12);
  await p.mouse.down();
  await p.mouse.move(box.x + 62, box.y + 54, { steps: 8 });
  await p.mouse.up();
  await click("保存草稿");
  await wait("已保存到");
  await snap("canvas-custom");
  const url = p.url();
  const layout = await p.evaluate(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith("ont.layout."))
      .map((k) => localStorage.getItem(k)),
  );
  assert.ok(layout.length);
  await p.reload();
  await wait("对象定义");
  // React Flow lays out edge paths after the designer panel has mounted.
  await p.locator(".react-flow__edge").nth(1).waitFor({ state: "attached" });
  assert.equal(await p.locator(".react-flow__edge").count(), 2);
  assert.deepEqual(
    await p.evaluate(() =>
      Object.keys(localStorage)
        .filter((k) => k.startsWith("ont.layout."))
        .map((k) => localStorage.getItem(k)),
    ),
    layout,
  );
  console.log("PASS canvas, keyboard, drag, layout, undo");
  const q = await ctx.newPage();
  await q.goto(url);
  await wait("对象定义", q);
  await field("业务说明", q).fill("第二窗口保留文本");
  await field("业务说明").fill("已保存的修改");
  await click("保存草稿");
  await wait("已保存到");
  await click("保存草稿", q);
  await wait("草稿冲突", q);
  await snap("conflict", q);
  await click("载入服务器草稿", q);
  await q.waitForFunction(() => document.querySelector("textarea")?.value === "已保存的修改");
  await q.close();
  await click("附件");
  await p.locator('input[type="file"]').setInputFiles({
    name: "建模依据.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("已复核的业务术语"),
  });
  await wait("建模依据.txt");
  await p.getByLabel("随版本发布").check();
  await click("准备发布");
  await wait("附件 · 建模依据.txt");
  await click("提交审阅");
  await wait("内容已冻结");
  const [inbox] = await Promise.all([
    ctx.waitForEvent("page"),
    p.getByText("在 Busabase Inbox 中审阅").click(),
  ]);
  await wait("打开本体工作台核对完整差异", inbox);
  await snap("inbox", inbox);
  await inbox.close();
  await click("退回");
  await wait("已退回");
  await click("提交审阅");
  await wait("内容已冻结");
  await click("确认并发布");
  await wait("版本已发布");
  await click("附件");
  assert.ok(await p.getByLabel("随版本发布").isChecked());
  await p.locator(".on-list").getByText("v1", { exact: true }).waitFor();
  await snap("attachment-version");
  await click("模型设计");
  await p.locator(".on-tree>button").filter({ hasText: "合同" }).first().click();
  await p.getByTitle("移除属性").last().click();
  await click("校验");
  await p.getByText("引用了不存在",{exact:false}).filter({visible:true}).first().waitFor();
  await snap("metric-block");
  await click("准备发布");
  await p.locator(".on-diff summary").filter({ hasText: "移除 · 金额" }).first().click();
  await click("定位指标 · 金额合计");
  assert.equal(await field("指标名称").inputValue(), "金额合计");
  await click("撤销");
  await click("校验");
  await wait("校验通过");
  console.log("PASS conflict, Inbox, reject/resubmit, broken metric dependency");
  const sources = (await api("list")).sources;
  const src = sources.find((s) => s.name === "供应商");
  const before = (await ctx.request.get(host + "/api/v1/bases")).status();
  assert.equal(before, 200);
  await create("已有表", "映射已有表 " + clock);
  await p.locator(".on-scroll label").filter({ hasText: src.slug }).first().click();
  await click("创建本体");
  await wait("对象定义");
  await click("数据映射");
  await click("检查数据");
  await wait("S01");
  await snap("mapping-existing");
  await click("准备发布");
  await click("提交审阅");
  await wait("内容已冻结");
  await click("确认并发布");
  await wait("版本已发布");
  await click("实例探索");
  await wait("S01");
  assert.equal((await api("list")).sources.length, sources.length);
  const [base] = await Promise.all([ctx.waitForEvent("page"), p.getByText("原表 ↗").click()]);
  await base.getByText("S01",{exact:true}).first().waitFor({timeout:45000});
  await snap("native-base", base);
  await base.close();
  console.log("PASS existing Base import, read-only mapping preview, original table");
  assert.deepEqual(errors, []);
} catch (e) {
  console.log("errors", errors.slice(0, 2));
  for (const pg of ctx.pages()) {
    console.log(pg.url(), (await pg.locator("body").innerText({timeout:3000}).catch(()=>"Document unavailable")).slice(-350));
    await snap("editor-fail-" + ctx.pages().indexOf(pg), pg).catch(()=>console.warn("Diagnostic screenshot unavailable"));
  }
  throw e;
} finally {
  await ctx.close();
  await browser.close();
}
