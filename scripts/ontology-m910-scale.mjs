import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import postgres from "postgres";

// Rows are synthetic. The Base tables and both published models, validation,
// instance browser, queries and approval lifecycle use the application APIs.
export async function scaleRun({ pg, post, seed, token, out, pass, url, source }) {
  assert.equal(pg.host, "127.0.0.1:15432");
  assert.equal(pg.pathname, "/ontology_m910_qa");
  const parts = [0, 1, 2, 3, 4];
  const draft = {
    concepts: parts.map((i) => ({
      id: "group" + i,
      label: "工序" + i,
      props: [{ id: "code" + i, label: "工序编号", kind: "text", required: true, key: true }],
    })),
    relations: parts.map((i) => ({
      id: "next" + i,
      label: "流转到",
      inverse: "源自",
      from: "group" + i,
      to: "group" + ((i + 1) % 5),
      many: true,
      min: 0,
    })),
    measures: [
      { id: "volume", concept: "group0", field: "code0", label: "首工序记录数", fn: "count" },
    ],
  };
  const data = await seed("规模装载", draft, []);
  const prefix = "m" + token;
  const db = postgres(pg.href, { max: 1 });
  const timing = {};
  const timed = async (label, work) => {
    const start = Date.now();
    const result = await work();
    timing[label] = Date.now() - start;
    return result;
  };
  try {
    await timed("load", () =>
      db.begin(async (t) => {
        // Reuse only fixture operation metadata. No business data is copied.
        const [sample] =
          await t`select r.space_id,r.created_by,c.operation_id,c.author from busabase_records r
        join busabase_commits c on c.id=r.head_commit_id where r.id=${source.state.live.rows[0].id}`;
        for (const i of parts) {
          const base = data.bases[i];
          const identity = data.state.sources.find((s) => s.id === base);
          const rp = prefix + "r" + i,
            cp = prefix + "c" + i,
            target = prefix + "r" + ((i + 1) % 5);
          await t`insert into busabase_commits(id,space_id,base_id,target_type,node_id,operation_id,payload,operation,message,author)
          select ${cp}::text||n,${sample.space_id},${base},'base',${identity.nodeId},${sample.operation_id},
            jsonb_build_object(${"code" + i}::text,${"S" + i + "-"}::text||n,
              ${"next" + i}::text,jsonb_build_array(${target}::text||n,${target}::text||((n+1)%20000),${target}::text||((n+2)%20000))),
            'record_create','M9 scale QA',${sample.author} from generate_series(0,19999) as n`;
          await t`insert into busabase_records(id,space_id,base_id,head_commit_id,status,created_by)
          select ${rp}::text||n,${sample.space_id},${base},${cp}::text||n,'active',${sample.created_by} from generate_series(0,19999) as n`;
          const [actual] =
            await t`select count(*)::int as rows,sum(jsonb_array_length(c.payload->${"next" + i}::text))::int as edges
          from busabase_records r join busabase_commits c on c.id=r.head_commit_id where r.base_id=${base}`;
          assert.equal(actual.rows, 20000);
          assert.equal(actual.edges, 60000);
        }
      }),
    );
  } finally {
    await db.end();
  }
  const mapped = structuredClone(data.state.model.draft);
  for (const c of mapped.concepts) c.strict = false;
  const { id, namespace } = await post("create", {
    name: "大规模工序追溯 " + token,
    draft: mapped,
  });
  const check = await timed("validate", () => post("check", { id, compact: true }));
  assert.deepEqual(check.issues, []);
  assert.equal(
    Object.values(check.check.counts).reduce((a, b) => a + b, 0),
    100000,
  );
  assert.equal(check.rows.length, 25);
  assert.equal(check.validation.strategy, "full");
  const warm = await timed("recheck", () => post("check", { id, compact: true }));
  assert.equal(warm.validation.strategy, "reused");
  assert.equal(warm.validation.examined, 0);
  assert.equal(warm.check.sourceDigest, check.check.sourceDigest);
  const { cr } = await timed("submit", () => post("submit", { id, revision: 1 }));
  await timed("publish", () => post("publish", { id, revision: 1, cr }));
  const info = await timed("open", () => post("get", { id, compact: true }));
  assert.equal(info.live.rows.length, 0);
  assert.equal(info.model.active, 1);
  assert.equal(
    Object.values(info.live.counts).reduce((a, b) => a + b, 0),
    100000,
  );
  const input = { id, version: 1, concept: "group0" };
  const first = await timed("firstPage", () => post("instance-page", input));
  assert.equal(first.rows.length, 50);
  assert.equal(first.metrics.volume, 20000);
  const last = await timed("lastPage", () => post("instance-page", { ...input, offset: 19950 }));
  assert.equal(last.rows.length, 50);
  assert.equal(new Set([...first.rows, ...last.rows].map((r) => r.id)).size, 100);
  const paths = await timed("twoHop", () =>
    post("instance-page", { ...input, row: prefix + "r00", depth: 2 }),
  );
  assert.equal(paths.steps.filter((s) => s.level === 1).length, 6);
  assert.ok(paths.steps.some((s) => s.id === prefix + "r24" && s.level === 2));
  assert.equal(paths.truncated, false);
  const answer = await timed("ask", () => post("query-ask", { id, intent: { metric: "volume" } }));
  assert.equal(answer.value, 20000);
  assert.equal(answer.engine, "postgres");
  const pageTimes = [];
  for (let i = 0; i < 5; i++) {
    await Promise.all(
      [0, 1, 2, 3].map(async (n) => {
        const start = Date.now();
        const r = await post("instance-page", { ...input, offset: (i * 4 + n) * 500 });
        assert.equal(r.rows.length, 50);
        assert.equal(r.metrics.volume, 20000);
        pageTimes.push(Date.now() - start);
      }),
    );
  }
  pageTimes.sort((a, b) => a - b);
  const plan = await post("query-plan", { id, intent: { metric: "volume" } });
  const indexDb = postgres(pg.href, { max: 1 });
  try {
    const key = prefix + "r00",
      head = prefix + "c00",
      updated = prefix + "updated";
    await indexDb.begin(async (t) => {
      await t`insert into busabase_commits(id,space_id,base_id,target_type,node_id,operation_id,payload,operation,message,author)
        select ${updated},space_id,base_id,target_type,node_id,operation_id,
          jsonb_build_object('code0','S0-new','next0',jsonb_build_array(${prefix + "r13"}::text)),'record_update','M9 delta QA',author
          from busabase_commits where id=${head}`;
      await t`update busabase_records set head_commit_id=${updated} where id=${key} and head_commit_id=${head}`;
    });
    const delta = await timed("delta", () => post("check", { id, compact: true }));
    assert.equal(delta.validation.strategy, "incremental");
    assert.equal(delta.validation.changed, 1);
    assert.ok(delta.validation.examined <= 4);
    await post("query-execute", { id, trace: plan.trace, signature: plan.signature }, true);
    const [entry] =
      await indexDb`select targets from ont_validation_index where model_id=${id} and record_id=${key}`;
    assert.deepEqual(entry.targets, [prefix + "r13"]);
    await indexDb`update busabase_records set head_commit_id=${head} where id=${key} and head_commit_id=${updated}`;
    const restored = await post("check", { id, compact: true });
    assert.equal(restored.validation.stamp, check.validation.stamp);
    assert.equal(restored.validation.strategy, "incremental");
    const [again] =
      await indexDb`select targets from ont_validation_index where model_id=${id} and record_id=${key}`;
    assert.equal(again.targets.length, 3);
    pass("十万行增量改键和换边、旧计划失效、恢复一致、并发分页", {
      changed: delta.validation.changed,
      examined: delta.validation.examined,
      concurrency: 4,
      requests: 20,
      p50: pageTimes[9],
      p95: pageTimes[18],
      peak: pageTimes[19],
    });
  } finally {
    await indexDb.end();
  }
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  try {
    const p = await browser.newPage({ viewport: { width: 1500, height: 930 } });
    p.setDefaultTimeout(45000);
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await timed("edgeSearch", async () => {
      await p.goto(url + "/ontology?node=" + id);
      await p.getByRole("button", { name: "实例探索", exact: true }).click();
      await p.getByText("1 / 400", { exact: false }).waitFor();
      assert.equal(await p.locator("tbody tr").count(), 50);
      await p.getByPlaceholder("搜索当前表").fill("S0-19999");
      await p.getByText("S0-19999", { exact: true }).click();
      await p.getByText(/流转到 → 工序1 · S1-19999/).waitFor();
      await p.getByText(/源自 → 工序4 · S4-19999/).waitFor();
      await p.getByRole("button", { name: "关系图谱", exact: true }).click();
      await p.getByLabel("搜索图谱").fill("S0-19999");
      await p.getByLabel("图谱起点").selectOption(prefix + "r19999");
      await p.getByLabel("展开层数").selectOption("3");
      await p.waitForFunction(
        () => document.querySelectorAll(".ox-map .react-flow__node").length > 0,
      );
      assert.ok((await p.locator(".ox-map .react-flow__node").count()) <= 60);
      await p.getByText(/仅展示部分结果，画布最多显示 60 个节点/).waitFor();
      assert.ok((await p.locator(".ox-map .react-flow__edge").count()) <= 120);
      await p.getByLabel("展开方向").selectOption("out");
      await p.getByLabel("展开方向").selectOption("both");
    });
    await p.screenshot({ path: out + "08-scale.png", fullPage: true });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
  pass("真实应用五表十万实例三十万条关系，校验、审批发布、分页、两跳、指标和 Edge 搜索", {
    synthetic: true,
    instances: 100000,
    edges: 300000,
    namespace,
    perTable: 20000,
    summaryBytes: Buffer.byteLength(JSON.stringify(info)),
    timingMs: timing,
  });
}
