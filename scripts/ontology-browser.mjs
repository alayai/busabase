import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

mkdirSync(".tmp/evidence", { recursive: true });
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "msedge" });
const p = await browser.newPage({
  viewport: { width: 1440, height: 940 },
  ...(process.env.ONTOLOGY_QA_VIDEO==="0"?{}:{recordVideo: { dir: ".tmp/evidence/video", size: { width: 1280, height: 840 } }}),
});
p.setDefaultTimeout(45000);
const errors = [];
p.on("pageerror", (e) => {
  errors.push(e.message);
  console.log(e.message);
});
p.on("dialog", (d) => d.accept());
const click = (t) => p.getByRole("button", { name: t, exact: true }).first().click();
const wait = (t) => p.getByText(t, { exact: false }).first().waitFor();
const snap = async (name) => {
  await p.waitForTimeout(500);
  await p.screenshot({ path: ".tmp/evidence/" + name + ".png" });
};
const label = (t) => p.getByLabel(t, { exact: true }).first();
async function save() {
  await click("保存实例");
  await p.getByRole("button", { name: "保存实例" }).waitFor({ state: "hidden" });
}
try {
  await p.goto(process.env.ONTOLOGY_TEST_URL || "http://127.0.0.1:15421/");
  await wait("创建本体");
  await snap("home");
  for (const name of ["采购管理", "设备维保"]) {
    const eq = name === "设备维保";
    await p.getByPlaceholder("例如，供应链管理").fill(name + " · 示例");
    await p.locator(".choose").filter({ hasText: name }).click();
    await click("创建本体");
    await wait("对象定义");
    await p.locator(".react-flow__node").first().waitFor();
    await snap(eq ? "maintenance" : "procurement");
    const note = "编号为稳定标识，名称允许重复";
    await label("业务说明").fill(note);
    await click("保存草稿");
    await wait("已保存到");
    await p.reload();
    await wait("对象定义");
    assert.equal(await label("业务说明").inputValue(), note);
    await click("数据映射");
    await click("生成表与关系");
    await wait("已回读");
    await snap("mappings");
    await click("准备发布");
    await click("提交审阅");
    await wait("内容已冻结");
    await snap("review");
    await click("确认并发布");
    await wait("版本已发布");
    await click("实例探索");
    await click("新增实例");
    if (eq) {
      await label("厂区 *").fill("A");
      await label("设备编号 *").fill("001");
      await label("名称").fill("空压机");
    } else {
      await label("供应商编码 *").fill("S01");
      await label("供应商名称").fill("华东精工");
    }
    await save();
    await click(eq ? "工单 · 0" : "采购订单 · 0");
    await click("新增实例");
    await label(eq ? "工单号 *" : "订单号 *").fill(eq ? "W1" : "PO1");
    if (!eq) {
      await label("金额").fill("1000");
      await label("批准日期").fill("2026-11-01");
    }
    await label("状态").selectOption(eq ? "已关闭" : "已批准");
    await label(eq ? "报修设备 *" : "向其采购 *").selectOption({ index: 1 });
    if (eq) {
      await click("取消");
      await click("技术员 · 0");
      await click("新增实例");
      await label("编号 *").fill("U1");
      await label("名称").fill("小林");
      await save();
      await click("工单 · 0");
      await click("新增实例");
      await label("工单号 *").fill("W1");
      await label("状态").selectOption("已关闭");
      await label("报修设备 *").selectOption({ index: 1 });
      await label("处理人 *").selectOption({ index: 1 });
    }
    await save();
    await click(eq ? "设备 · 1" : "供应商 · 1");
    await click("查看");
    await wait(eq ? "维修工单 →" : "供应订单 →");
    await snap(eq ? "reverse-equipment" : "reverse-orders");
    console.log(name, p.url(), await p.locator(".on-path").first().innerText());
    await click("本体库");
    await wait("创建本体");
  }
  await snap("library");
  assert.equal(errors.length, 0);
  console.log("PASS");
} catch (e) {
  console.log((await p.locator("body").innerText({timeout:3000}).catch(()=>"Document unavailable")).slice(0, 790));
  await snap("failure").catch(()=>console.warn("Diagnostic screenshot unavailable"));
  throw e;
} finally {
  await p.context().close();
  await browser.close();
}
