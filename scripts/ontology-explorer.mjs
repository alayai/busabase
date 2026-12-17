import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
export async function verifyExplorer({ url, p, m, ids, out, pass, call, publish }) {
  const browser = await chromium.launch({ channel: "msedge" });
  const page = await browser.newPage({ viewport: { width: 1460, height: 980 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(10000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = (name) => button(name).first().click();
  const select = (s, value) => page.getByLabel(s, { exact: true }).selectOption(value);
  const shot = (name) => page.screenshot({ path: out + name + ".png", fullPage: true });
  const width = async () =>
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  try {
    await page.goto(url + "/ontology?open=" + p.namespace + "&step=8");
    await page.locator(".ox-node").first().waitFor();
    assert.equal(await page.locator(".ox-node").count(), 5);
    await select("关系类型", "item");
    await page.getByText("2 个节点 · 1 条关系").waitFor();
    await click("实例图");
    await page.getByLabel("搜索图谱").fill("S01");
    await select("图谱起点", ids.S01);
    await select("展开层数", "3");
    await select("展开方向", "out");
    await page.getByText("1 个节点 · 0 条关系").waitFor();
    await select("展开方向", "both");
    await select("定位节点", ids.M01);
    assert.match(
      await page.locator(".ox-path").innerText(),
      /S01.*供应订单.*包含明细.*引用物料.*M01/,
    );
    await click("核验文档证据");
    await page.locator(".ox-proof blockquote").filter({ hasText: "Q01" }).waitFor();
    await shot("m17-graph");
    await page.setViewportSize({ width: 390, height: 850 });
    await width();
    await shot("m17-mobile");
    await page.setViewportSize({ width: 1460, height: 980 });
    await click("以此为起点问答");
    await page.locator(".oq").waitFor();
    assert.equal(
      await page
        .locator(".oq select")
        .evaluateAll((xs, id) => xs.some((x) => x.value === id), ids.M01),
      true,
    );
    await click("生成计划");
    await click("执行计划");
    await click("查看证据对象");
    await page.locator(".ox aside h3").filter({ hasText: "Q01" }).waitFor();
    await click("打开业务应用");
    await page.locator(".ov-app h3").filter({ hasText: "质量异常" }).waitFor();
    await page.locator(".on-path").filter({ hasText: "M01" }).first().click();
    await page.locator(".ov-app h3").filter({ hasText: "物料" }).waitFor();
    await click("查看关系图谱");
    await page.locator(".ox aside h3").filter({ hasText: "M01" }).waitFor();
    pass(
      "M17 Edge model, relation filter, 3-hop direction, M01/Q01 evidence, question and application drilldown, 390px",
    );
    await page.goto(url + "/ontology?open=" + m.namespace + "&step=9");
    await page.getByLabel("视图名称").fill("设备卡片");
    await click("卡片");
    await click("保存视图");
    await page.getByText(/已保存到此浏览器/).waitFor();
    await page.reload();
    await page.locator(".ov-cards").waitFor();
    assert.equal(await page.getByLabel("视图名称").inputValue(), "设备卡片");
    await click("新增实例");
    await page.locator("#instance-plant").fill("Test");
    await page.locator("#instance-serial").fill("QA-17");
    await page.locator("#instance-name").fill("临时设备");
    await click("保存实例");
    const card = page.locator(".ov-cards button").filter({ hasText: "QA-17" });
    await card.click();
    await page.locator("#instance-name").fill("修改后");
    await click("保存实例");
    await card.filter({ hasText: "修改后" }).click();
    await shot("m18-app");
    page.once("dialog", (d) => d.accept());
    await page.getByTitle("归档记录").click();
    await page.getByText("记录已归档", { exact: true }).waitFor();
    assert.equal(await card.count(), 0);
    await page.getByRole("button", { name: /^工单 ·/ }).click();
    await page.locator(".ov-metrics").filter({ hasText: "关闭率" }).waitFor();
    await page.locator(".ov summary").first().click();
    await page.locator(".ov label").filter({ hasText: "关闭率" }).click();
    assert.equal(await page.locator(".ov-metrics strong").count(), 0);
    await page.setViewportSize({ width: 390, height: 850 });
    await width();
    await page.setViewportSize({ width: 1460, height: 980 });
    const state = await call("get", { id: m.id });
    const draft = state.model.draft;
    draft.concepts[0].props.find((x) => x.id === "name").label = "设备全称";
    const saved = await call("save", { id: m.id, revision: state.model.revision, draft });
    await publish(m.id, saved.revision);
    await page.reload();
    await page.getByText(/应用升级预览/).click();
    await click("预览视图 · 设备卡片");
    await page.locator(".ov-cards").filter({ hasText: "设备全称" }).waitFor();
    await shot("m18-upgrade");
    await click("关系图谱");
    await select("对比版本", "1");
    await page.locator('.ox-node [data-change="修改"]').first().waitFor();
    await page.getByText(/设备全称 · 兼容/).waitFor();
    assert.deepEqual(errors, []);
    pass(
      "M18 Edge view reload, create, update, archive, metric selection, width, v1 to v2 upgrade, graph impact",
    );
  } catch (e) {
    console.error((await page.locator("body").innerText()).slice(-820), errors);
    await shot("m1718-failure");
    throw e;
  } finally {
    await browser.close();
  }
}
