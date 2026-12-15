// Exercise the two T18 task paths in isolated browser contexts. Never create human trial records.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "@playwright/test";

const host = "http://127.0.0.1:15421";
const target = ".tmp/evidence/t18-automated.json";
const verify = process.argv.includes("--verify");
const runs = verify ? JSON.parse(readFileSync(target, "utf8")) : [];
const browser = await chromium.launch({ channel: "msedge" });
const errors = [];
const api = async (action, data = {}) => {
  const response = await fetch(host + "/api/ontology", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-ontology": "workbench" },
    body: JSON.stringify({ action, ...data }),
  });
  assert.equal(response.status, 200);
  return response.json();
};
const read = async (slug) => {
  const found = (await api("list")).models.find((r) => r.slug === slug);
  const info = await api("get", { id: found.id });
  assert.equal(info.live.issues.length, 0);
  assert.equal(info.history.length, 1);
  assert.equal(info.model.active, 1);
  assert.equal(info.history[0].body.concepts.length, 3);
  assert.equal(info.history[0].body.relations.length, 2);
  return {
    slug,
    version: info.model.active,
    digest: info.history[0].digest,
    heads: info.live.rows.map((r) => [r.id, r.head]),
  };
};
try {
  for (const [i, task] of ["采购", "维保"].entries()) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const p = await ctx.newPage();
    p.on("dialog", (d) => d.accept());
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(10000);
    const click = (t) => p.getByRole("button", { name: t, exact: true }).first().click();
    const field = (t) => p.getByLabel(t, { exact: true }).first();
    const wait = (t) => p.getByText(t, { exact: false }).first().waitFor();
    const create = async (code, name, links = []) => {
      await click("新增实例");
      await field("编号 *").fill(code);
      await field("名称").fill(name);
      for (const t of links) await field(t + " *").selectOption({ index: 1 });
      await click("保存实例");
      await p.getByRole("button", { name: "保存实例" }).waitFor({ state: "hidden" });
    };
    try {
      if (verify) {
        assert.deepEqual(await read(runs[i].slug), runs[i]);
        await p.goto(host + "/ontology?open=" + runs[i].slug);
      } else {
        await p.goto(host + "/ontology");
        await p.getByPlaceholder("例如，供应链管理").fill("自动化走查 " + task + " " + Date.now());
        await p
          .locator(".choose")
          .filter({ hasText: i ? "已有表" : "空白" })
          .click();
        if (i) {
          for (const slug of ["t18-equipment", "t18-technician", "t18-work-order"])
            await p
              .locator(".on-scroll label")
              .filter({ hasText: slug })
              .getByRole("checkbox")
              .check();
        }
        await click("创建本体");
        if (!i) {
          for (const label of ["供应商", "订单", "物料"]) {
            await click(label === "供应商" ? "添加第一个对象" : "添加对象");
            await field("对象名称").fill(label);
          }
          for (const [end, name, inverse] of [
            ["供应商", "向其采购", "供应订单"],
            ["物料", "关联物料", "涉及订单"],
          ]) {
            await click("添加关系");
            await p.getByLabel("起始对象").selectOption({ label: "订单" });
            await p.getByLabel("目标对象").selectOption({ label: end });
            await field("关系名称").fill(name);
            await field("反向关系").fill(inverse);
            await field("必须关联目标").check();
          }
        } else {
          await p.locator(".on-tree>button").filter({ hasText: "设备" }).first().click();
          await p.getByLabel("业务键", { exact: true }).nth(1).check();
          for (const [name, label] of [
            ["报修设备", "维修工单"],
            ["处理人", "经办工单"],
          ]) {
            await click(name);
            await field("必须关联目标").check();
            await field("反向关系").fill(label);
          }
        }
        await click("数据映射");
        if (!i) {
          await click("生成表与关系");
          await wait("已回读");
        }
        await click("检查数据");
        await wait("模型与数据校验通过");
        await click("准备发布");
        await click("提交审阅");
        await wait("内容已冻结");
        await click("确认并发布");
        await wait("版本已发布");
      }
      await click("实例探索");
      if (!i && !verify) {
        await click("供应商 · 0");
        await create("S01", "华东精工");
        await click("物料 · 0");
        await create("M01", "隔热垫");
        await click("订单 · 0");
        await create("PO1", "采购 001", ["向其采购", "关联物料"]);
      }
      await click(i ? "设备 · 2" : "供应商 · 1");
      const checkLinks = async (value, expected) => {
        await p
          .locator("tbody tr")
          .filter({ has: p.getByRole("cell", { name: value, exact: true }) })
          .getByRole("button", { name: "查看" })
          .click();
        await p.locator(".on-path").first().waitFor();
        const results = await p.locator(".on-path").allTextContents();
        assert.deepEqual(results.map((s) => s.trim().split(" ").at(-1)).sort(), expected);
      };
      if (i) {
        await checkLinks("B", ["W3"]);
        await checkLinks("A", ["W1", "W2"]);
      } else await checkLinks("S01", ["PO1"]);
      if (!verify) runs.push(await read(new URL(p.url()).searchParams.get("open")));
      await p.screenshot({
        path:
          ".tmp/evidence/t18-" + (i ? "existing" : "blank") + (verify ? "-restart" : "") + ".png",
      });
      console.log(
        "PASS automated T18 rehearsal",
        task,
        verify ? "restart" : "initial",
        runs[i].slug,
        runs[i].heads.length,
      );
    } catch (e) {
      console.log((await p.locator("body").innerText()).slice(-500));
      throw e;
    } finally {
      await ctx.close();
    }
  }
  assert.deepEqual(errors, []);
  if (!verify) writeFileSync(target, JSON.stringify(runs, null, 2));
} finally {
  await browser.close();
}
