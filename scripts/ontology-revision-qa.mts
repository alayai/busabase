import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import postgres from "postgres";
import { closeDb } from "../packages/busabase-core/src/db/index.ts";
import { runWithLocalContext } from "../packages/busabase-core/src/context.ts";
import { handle } from "../packages/busabase-core/src/domains/ontology/service.ts";
import { hash } from "../packages/busabase-core/src/domains/ontology/connectors.ts";
import { baseConcept, baseProp } from "../packages/busabase-core/src/domains/ontology/discovery.ts";

const pg = new URL(process.env.PG_DATABASE_URL!);
const bucket = new URL(process.env.STORAGE_URL!);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(pg.pathname, "/ontology_test_mvp");
assert.equal(bucket.host, "127.0.0.1:19000");
assert.equal(bucket.pathname, "/ontology-mvp-test");
const db = postgres(pg.href, { max: 2 });
const credential = randomUUID();
Object.assign(process.env, {
  ONTOLOGY_LOCAL: "1",
  ONTOLOGY_TEAM: "0",
  ONTOLOGY_CONNECTION_KEY: randomUUID(),
});
const doc = {
  id: "doc",
  knowledge_base_id: "kb",
  parse_status: "completed",
  enable_status: "enabled",
};
const texts = [
  "采购单金额选填。采购单金额单位为万元。",
  "采购单金额单位为元。",
  "采购单又称采购订单。",
  "大额采购仅统计金额超过10万元。",
];
const revisions = [1, 1, 1, 1];
const server = createServer((req, res) => {
  if (req.headers["x-api-key"] !== credential) return res.writeHead(403).end();
  const url = req.url?.split("?")[0];
  const ok = (data: unknown) =>
    res.end(
      JSON.stringify({ success: true, data, total: Array.isArray(data) ? data.length : undefined }),
    );
  const blocks = texts.map((content, i) => ({
    id: "b" + i,
    knowledge_base_id: "kb",
    knowledge_id: doc.id,
    is_enabled: true,
    chunk_index: i,
    content_revision: revisions[i],
    content,
  }));
  if (url === "/api/v1/knowledge-bases/kb") return ok({ id: "kb" });
  if (url === "/api/v1/knowledge-bases/kb/knowledge") return ok([doc]);
  if (url === "/api/v1/knowledge/doc") return ok(doc);
  if (url === "/api/v1/chunks/doc") return ok(blocks);
  const block = blocks.find((b) => url === "/api/v1/chunks/by-id/" + b.id);
  if (block) return ok(block);
  res.writeHead(404).end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const address = server.address();
assert(address && typeof address === "object");
try {
  await runWithLocalContext({}, async () => {
    const concept = baseConcept("order", "采购单");
    concept.props = [
      baseProp("code", "编号", "text", true),
      { ...baseProp("amount", "金额", "number"), unit: "元" },
    ];
    const draft = {
      concepts: [concept],
      relations: [],
      measures: [
        {
          id: "total",
          label: "大额采购",
          concept: "order",
          field: "amount",
          fn: "sum",
          unit: "元",
          scale: 2,
          filters: [{ field: "amount", op: "gt", value: "10000000" }],
        },
      ],
    };
    let id = "";
    const call = async (action: string, args: Record<string, unknown> = {}): Promise<any> =>
      handle({ action, id, ...args });
    id = (await call("create", { name: "变更回归" + randomUUID().slice(0, 6), draft })).id;
    const { source } = await call("source-connect", {
      name: "文档",
      connection: {
        kind: "weknora",
        endpoint: "http://127.0.0.1:" + address.port,
        scope: "kb",
        auth: "api-key",
        token: credential,
      },
    });
    let { revision } = await call("provision", { revision: 1 });
    const publish = async () => {
      const { cr } = await call("submit", { revision, confirmBreaking: true });
      return (await call("publish", { cr, revision })).version;
    };
    assert.equal(await publish(), 1);
    for (const amount of [500000, 20000000, 20000001]) {
      await call("write", { version: 1, concept: "order", values: { code: "O" + amount, amount } });
    }
    const first = await call("get");
    revision = first.model.revision;
    const model = first.model.draft;
    const origin = "ai/" + randomUUID();
    const [modelRow] = await db`select space_id from ont_models where id=${id}`;
    const space = modelRow.space_id;
    await db`insert into ont_catalogs(id,space_id,model_id,source,baseline)
      values(${randomUUID()},${space},${id},${origin},${db.json(model)})`;
    // Only the original AI decisions are fixtures. Scanning, CAS, validation,
    // adoption, publication and rollback checks use the real service + PostgreSQL.
    async function accepted(index: number, path: string, start = 0) {
      const evidence = {
        source,
        document: doc.id,
        chunk: "b" + index,
        start,
        end: texts[index].length,
        revision: "1",
        digest: hash(texts[index]),
        truncated: start > 0,
      };
      const ai = {
        provider: "Ollama",
        documents: [evidence],
        applied: { revision: index + 2, paths: [path], actor: "qa" },
        basis: [
          {
            id: path.split("/")[0],
            label: path,
            matches: [{ index: 0, start, end: evidence.end, polarity: "positive" }],
          },
        ],
      };
      const run = randomUUID();
      await db`insert into ont_import_runs(id,space_id,model_id,source,revision,artifact_hash,status,report)
        values(${run},${space},${id},${origin},${index + 1},${hash(ai)},'applied',${db.json({ model, ai })})`;
      return run;
    }
    const older = await accepted(0, "amount/*");
    await accepted(1, "amount/unit");
    const sync = async () => {
      let task = await call("wk-sync-start", { source, key: randomUUID() });
      for (let n = 0; n < 10 && task.state === "queued"; n++)
        task = await call("wk-sync-step", { source, job: task.id });
      assert.equal(task.state, "done");
      return task.id;
    };
    await sync();
    texts[0] = "采购单金额必填。采购单金额单位为万元。";
    revisions[0]++;
    let job = await sync();
    const impact = async (key?: string) => call("wk-sync-impact", { source, job, revision, key });
    const initial = await impact();
    assert.equal(initial.options.length, 1);
    assert.deepEqual(
      initial.rows.filter((r: any) => r.state === "review").map((r: any) => r.path),
      ["amount/required"],
    );
    await db`update ont_import_runs set report=jsonb_set(report,'{ai,applied,paths}','["amount/required"]'::jsonb) where id=${older}`;
    assert.equal((await impact()).options.length, 1);
    console.log("PASS independent field history, including wildcard supersession");
    await accepted(3, "total/filters");
    const goal = "大额采购仅统计金额超过20";
    texts[3] = "甲".repeat(1599 - goal.length) + "。" + goal + "万元。";
    revisions[3]++;
    job = await sync();
    const clipped = await impact();
    assert.equal(clipped.options[0].chunk, "b3");
    assert(!clipped.rows.some((r: any) => r.state === "review"));
    texts[3] = goal + "万元。";
    revisions[3]++;
    job = await sync();
    const threshold = await impact();
    assert.equal(threshold.rows[0].path, "total/filters");
    assert.match(threshold.rows[0].proposed, /20000000/);
    revision = (
      await call("wk-sync-apply", {
        source,
        job,
        revision,
        key: threshold.key,
        pinned: threshold.pinned,
        selected: ["total/filters"],
      })
    ).revision;
    console.log("PASS truncated threshold blocked, complete threshold adopted in minor units");
    await accepted(2, "order/aliases", 7);
    texts[2] = "短句。";
    revisions[2]++;
    job = await sync();
    const brokenKey = (await impact()).options.find((o: any) => o.chunk === "b2").key;
    const broken = await impact(brokenKey);
    assert.equal(broken.unavailable, true);
    assert(broken.options.length >= 2);
    assert.equal(broken.pinned, undefined);
    await assert.rejects(
      call("wk-sync-apply", {
        source,
        job,
        revision,
        key: broken.key,
        pinned: "0".repeat(64),
        selected: ["order/aliases"],
      }),
      /DOCUMENT_REQUIRED/,
    );
    const other = await impact(broken.options.find((x: any) => x.chunk === "b0").key);
    assert.equal(other.rows[0].state, "review");
    const args = {
      source,
      job,
      revision,
      key: other.key,
      pinned: other.pinned,
      selected: ["amount/required"],
    };
    const result = await call("wk-sync-apply", args);
    assert.equal(result.applied, 1);
    await assert.rejects(call("wk-sync-apply", args), /草稿已更新/);
    revision = result.revision;
    const inspect = await call("get");
    assert.equal(inspect.history[0].body.concepts[0].props[1].required, false);
    assert.equal(inspect.model.draft.concepts[0].props[1].required, true);
    assert.equal(inspect.model.draft.concepts[0].props[1].unit, "元");
    assert.equal(await publish(), 2);
    const after = await call("get");
    assert.deepEqual(
      after.history.map((v: any) => v.body.concepts[0].props[1].required),
      [true, false],
    );
    for (const evidence of [false, true]) {
      const answer = await call("query-ask", { intent: { metric: "total", evidence } });
      assert.equal(answer.engine, evidence ? "model" : "postgres");
      assert.equal(answer.value, 200000.01);
    }
    console.log(
      "PASS PostgreSQL and model both exclude 5000 and exactly 200000 yuan, return 200000.01",
    );
    await call("archive", { revision: after.model.revision });
    console.log(
      "PASS shortened evidence isolated, valid change accepted, replay denied, v1 preserved and v2 published",
    );
  });
} finally {
  server.closeAllConnections();
  server.close();
  await db.end();
  await closeDb();
}
