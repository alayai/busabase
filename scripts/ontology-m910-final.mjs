import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

const percentile = (xs, p) => [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * p) - 1];
const cases = JSON.parse(readFileSync("docs/ontology/examples/ai-quality-v1.json", "utf8"));
const property = (id, label, kind = "text", key = false) => ({
  id,
  label,
  kind,
  key,
  required: key,
});

export async function finalChecks({
  post,
  seed,
  env,
  pg,
  token,
  url,
  out,
  pass,
  chromium,
  postgres,
}) {
  assert.equal(pg.pathname, "/ontology_m910_qa");
  const db = postgres(pg.href, { max: 2 });
  try {
    const times = [],
      samples = [];
    for (let i = 0; i < 4; i++) {
      const draft = {
        concepts: ["a", "b", "c"].map((k) => ({
          id: k,
          label: "测试" + k,
          props: [property(k + "code", "编号", "text", true)],
        })),
        relations: [
          { id: "ab", label: "前序", inverse: "后序", from: "a", to: "b", many: false, min: 0 },
          { id: "bc", label: "前序", inverse: "后序", from: "b", to: "c", many: false, min: 0 },
        ],
      };
      const { id } = await post("create", { name: "映射耗时 " + token + i, draft });
      const start = Date.now();
      const result = await post("provision", { id, revision: 1 });
      const after = Date.now();
      const read = await post("get", { id, compact: true });
      assert.equal(read.model.draft.concepts.filter((c) => c.base).length, 3);
      assert.equal(
        read.model.draft.concepts.filter((c) => Object.keys(c.mapping).length === 2).length,
        2,
      );
      times.push(Date.now() - start);
      samples.push({ ...result.timings, readbackMs: Date.now() - after, overallMs: times.at(-1) });
    }
    pass("三表两关系建表和回读，阶段计时", {
      samples,
      p50: percentile(times, 0.5),
      p95: percentile(times, 0.95),
    });
    const m = await seed(
      "财务验证",
      {
        concepts: [
          {
            id: "bill",
            label: "账单",
            props: [
              property("code", "编号", "text", true),
              property("qty", "金额", "number"),
              property("ccy", "币种"),
              property("booked", "记账日", "date"),
              property("area", "地区"),
              property("state", "状态"),
            ],
          },
        ],
        relations: [],
        measures: [
          {
            id: "fee",
            label: "入账金额",
            concept: "bill",
            field: "qty",
            fn: "sum",
            scale: 2,
            currencyField: "ccy",
            currency: "CNY",
            timeField: "booked",
            filters: [{ field: "state", op: "eq", value: "通过" }],
          },
          {
            id: "cross",
            label: "全币种",
            concept: "bill",
            field: "qty",
            fn: "sum",
            currencyField: "ccy",
          },
          {
            id: "success",
            label: "通过率",
            concept: "bill",
            field: "code",
            fn: "ratio",
            numerator: { field: "state", op: "eq", value: "通过" },
          },
        ],
      },
      [
        ["A", 1050, "CNY", "2026-11-01", "南", "通过"],
        ["B", 2050, "CNY", "2026-11-02", "北", "通过"],
        ["C", 500, "USD", "2026-11-10", "南", "通过"],
        ["D", 1300, "CNY", "2026-12-01", "北", "通过"],
        ["E", 7700, "CNY", "2026-11-02", "南", "退回"],
      ].map(([code, qty, ccy, booked, area, state]) => [
        "bill",
        { code, qty, ccy, booked, area, state },
      ]),
    );
    const ask = (intent) => post("query-ask", { id: m.id, intent });
    const fee = await ask({ metric: "fee", month: "2026-11", group: "area" });
    assert.equal(fee.engine, "postgres");
    assert.equal(fee.minor, 3100);
    assert.deepEqual(
      fee.groups.map((x) => x.value).sort((a, b) => a - b),
      [10.5, 20.5],
    );
    assert.equal((await ask({ metric: "cross" })).status, "clarify");
    const ratio = await ask({ metric: "success", filters: [{ field: "area", value: "南" }] });
    assert.equal(ratio.value, 2 / 3);
    assert.equal(ratio.numerator, 2);
    assert.equal(ratio.denominator, 3);
    const page = await post("instance-page", { id: m.id, version: 1, concept: "bill" });
    assert.equal(page.metrics.fee, 44);
    assert.equal(page.metrics.cross, null);
    assert.equal(page.metrics.success, 0.8);
    pass("PostgreSQL 条件、月份、分组、币种与比率，混币拒算", {
      minor: fee.minor,
      ratio: ratio.value,
      groups: fee.groups.length,
    });
    const change = (values, key = randomUUID()) =>
      post("write", { id: m.id, version: 1, concept: "bill", values, key });
    const race = await Promise.allSettled([change({ code: "并发" }), change({ code: "并发" })]);
    assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
    const current = await post("get", { id: m.id });
    assert.equal(current.live.rows.filter((r) => r.values.code === "并发").length, 1);
    const first = current.live.rows[0];
    await post(
      "write",
      {
        id: m.id,
        version: 1,
        concept: "bill",
        values: { code: "B" },
        row: first.id,
        head: first.head,
      },
      true,
    );
    const both = await Promise.all([
      post("check", { id: m.id }),
      post("check", { id: m.id, compact: true }),
    ]);
    assert.deepEqual(both[0].issues, both[1].issues);
    assert.deepEqual(both[0].check.counts, both[1].check.counts);
    pass("并发同键写入只有一次成功，重复改键拒绝，全量与增量校验一致");

    const scores = [];
    for (const example of cases) {
      const { id, namespace } = await post("create", {
        name: "AI 质量 " + example.domain + " " + token,
      });
      const documents = [];
      for (const text of example.documents) {
        const { doc } = await post("doc-create", {
          id,
          name: "样例 " + example.domain + documents.length,
          data: text,
        });
        const { source } = await post("source-add", {
          id,
          name: "证据 " + (documents.length + 1),
          config: { kind: "doc", doc },
        });
        const { fingerprint } = await post("ai-context", { id, evidence: { source } });
        documents.push({ source, fingerprint });
      }
      const advanced = example.domain === "维保";
      const request = { id, revision: 1, consent: true, goal: example.goal, advanced, documents };
      const started = Date.now();
      let preview;
      if (advanced) {
        const cancelled = await post("ai-queue", { ...request, key: randomUUID() });
        await post("ai-cancel", { id, job: cancelled.id });
        assert.equal((await post("ai-step", { id, job: cancelled.id })).state, "cancelled");
        const key = randomUUID();
        const task = await post("ai-queue", { ...request, key });
        assert.equal((await post("ai-queue", { ...request, key })).id, task.id);
        await post("ai-queue", { ...request, key, goal: "another" }, true);
        const [sealed] = await db`select input from ont_jobs where id=${task.id}`;
        assert.ok(sealed.input.sealed && !JSON.stringify(sealed).includes("厂区"));
        const runWorker = () =>
          promisify(execFile)(
            process.execPath,
            [
              "--conditions=react-server",
              "--import",
              "tsx",
              "scripts/ontology-worker.mts",
              "--once",
              "--model=" + id,
            ],
            { windowsHide: true, encoding: "utf8", timeout: 330000, env },
          );
        try {
          await runWorker();
        } catch (error) {
          const state = (await post("ai-jobs", { id })).find((j) => j.id === task.id);
          if (!["AI_INVALID", "AI_SCOPE"].includes(state?.error)) throw error;
          pass("首次模型响应被结构校验拒绝，使用同一任务重试一次", {
            error: state.error,
            domain: example.domain,
          });
          await post("ai-retry", { id, job: task.id });
          await runWorker();
        }
        const jobs = await post("ai-jobs", { id });
        const result = jobs.find((j) => j.id === task.id);
        assert.equal(result.state, "done", JSON.stringify(result));
        assert.equal(result.stage, 3);
        assert.ok(!(await db`select input from ont_jobs where id=${task.id}`)[0].input.sealed);
        preview = await post("ai-result", { id, job: task.id });
        assert.ok(preview.report.ai.analysis);
        const body = preview.report.model;
        const device = body.concepts.find((c) => c.label === "设备");
        assert.deepEqual(
          device.props.filter((p) => p.key).map((p) => p.label),
          ["厂区", "设备编号"],
        );
        assert.ok(device.aliases.includes("机器"));
        assert.equal(body.relations[0].to, device.id);
        assert.equal(body.relations[0].min, 1);
        assert.equal(body.relations[0].many, false);
        const browser = await chromium.launch({ channel: "msedge", headless: true });
        try {
          const p = await browser.newPage({ viewport: { width: 1480, height: 960 } });
          await p.goto(url + "/ontology?node=" + id);
          const button = (name) => p.getByRole("button", { name, exact: typeof name === "string" });
          await button("建模建议").click();
          await button("查看建模结果").click();
          await p.getByText(/语义复核 · 补充定位/).waitFor();
          await button("仅选全部新增").click();
          for (const b of await p.getByLabel(/已复核文档冲突/).all()) await b.check();
          await p.getByLabel(/采纳说明/).fill("QA 按设备台账复核");
          await p.screenshot({ path: out + "10-ai-background.png", fullPage: true });
          await button(/应用至草稿/).click();
          await p.getByText(/已采纳 .* 项至草稿/).waitFor();
          const draft = (await post("get", { id })).model;
          draft.draft.concepts.find((c) => c.id === device.id).description = "按厂区管理的维保设备";
          await post("save", { id, revision: draft.revision, draft: draft.draft });
          const [history] = await post("ai-history", { id });
          assert.ok(history.ai.feedback.some((x) => x.current === "按厂区管理的维保设备"));
          assert.equal(history.ai.applied.reason, "QA 按设备台账复核");
          await p.reload();
          await button("审阅与版本").click();
          await p.getByText("AI 建模依据与采纳记录").click();
          await p.getByText(/采纳后修改 ·/).click();
          await p
            .getByText(/按厂区管理的维保设备/)
            .first()
            .waitFor();
          await p.screenshot({ path: out + "11-feedback.png", fullPage: true });
          pass("后台 AI、加密、取消、重复请求、复合键、方向、别名、人工采纳及修改对比", {
            namespace,
            adopted: history.ai.applied.paths.length,
            offered: history.ai.offered,
            edits: history.ai.feedback.length,
          });
        } finally {
          await browser.close();
        }
      } else {
        try {
          preview = await post("ai-preview", request);
        } catch (error) {
          if (!/AI_INVALID|AI_SCOPE/.test(error.message)) throw error;
        }
      }
      const actual = preview?.report.model ?? { concepts: [], relations: [] };
      const names = Object.keys(example.keys);
      const objects = actual.concepts.filter((c) => names.includes(c.label));
      const identities = objects.filter(
        (c) =>
          JSON.stringify(c.props.filter((p) => p.key).map((p) => p.label)) ===
          JSON.stringify(example.keys[c.label]),
      );
      const [left, verb, right, many] = example.link;
      const hit = actual.relations.some(
        (r) =>
          r.label === verb &&
          r.many === many &&
          objects.some((c) => c.label === left && c.id === r.from) &&
          objects.some((c) => c.label === right && c.id === r.to),
      );
      const fields = example.fields ?? example.keys;
      const evidenceConflicts =
        preview?.report.ai.basis.filter((b) => b.conflict && !b.conflict.startsWith("方向建议")) ??
        [];
      const matching = objects.reduce(
        (n, c) => n + c.props.filter((p) => fields[c.label]?.includes(p.label)).length,
        0,
      );
      scores.push({
        domain: example.domain,
        ms: Date.now() - started,
        generated: !!preview,
        expected: names.length,
        returned: actual.concepts.length,
        objects: objects.length,
        keys: identities.length,
        fields: matching,
        expectedFields: Object.values(fields).flat().length,
        returnedFields: actual.concepts.reduce((n, c) => n + c.props.length, 0),
        expectedConflicts: Number(!!example.conflict),
        detectedConflicts: evidenceConflicts.length,
        matchedConflicts: Number(
          !!example.conflict && evidenceConflicts.some((b) => b.label.includes(example.conflict)),
        ),
        relations: Number(hit),
        returnedLinks: actual.relations.length,
        conflicts: preview?.report.ai.basis.filter((b) => b.conflict).length ?? 0,
        outputHash: preview?.report.ai.outputHash,
      });
    }
    writeFileSync(out + "quality.json", JSON.stringify(scores, null, 2) + "\n");
    const sum = (k) => scores.reduce((n, x) => n + x[k], 0);
    pass("四领域真实模型固定题集逐项计分，未生成项计零", {
      scenarios: scores.length,
      generated: sum("generated"),
      objects: sum("objects"),
      keys: sum("keys"),
      links: sum("relations"),
      expectedObjects: sum("expected"),
      returnedObjects: sum("returned"),
      fieldPrecision: sum("returnedFields") ? sum("fields") / sum("returnedFields") : null,
      fieldRecall: sum("fields") / sum("expectedFields"),
      fields: sum("fields"),
      expectedFields: sum("expectedFields"),
      returnedFields: sum("returnedFields"),
      returnedLinks: sum("returnedLinks"),
      expectedConflicts: sum("expectedConflicts"),
      detectedConflicts: sum("detectedConflicts"),
      matchedConflicts: sum("matchedConflicts"),
    });
    const id = (await post("create", { name: "后台取消 " + token })).id;
    const task = await post("ai-queue", {
      id,
      key: randomUUID(),
      revision: 1,
      consent: true,
      goal: cases[0].goal,
    });
    const running = post("ai-step", { id, job: task.id });
    for (let i = 0; i < 40; i++) {
      if ((await post("ai-jobs", { id }))[0].state === "running") break;
      await delay(50);
    }
    assert.equal((await post("ai-cancel", { id, job: task.id })).state, "cancelled");
    assert.equal((await running).state, "cancelled");
    assert.equal(
      (await db`select count(*)::int n from ont_import_runs where model_id=${id}`)[0].n,
      0,
    );
    pass("进行中的推理取消后不保存预览");
  } finally {
    await db.end();
  }
}
