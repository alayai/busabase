// Read-only service identity on the isolated QA server. No user token is used.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";

const pg = new URL(process.env.PG_DATABASE_URL),
  bucket = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(bucket.host, "127.0.0.1:19000");
pg.pathname = "/ontology_test_mvp";
bucket.pathname = "/ontology-mvp-test";
const build = readFileSync("apps/busabase/.next/BUILD_ID", "utf8").trim();
const team = readFileSync(".tmp/evidence/release/team.txt", "utf8");
assert.ok(team.includes(build) && team.includes("T36/T37"));
const db = postgres(pg.href, { max: 1 });
const subject = randomUUID(),
  token = randomUUID(),
  origin = "http://127.0.0.1:15438";
let app;
try {
  const [m] =
    await db`select id,space_id from ont_models where space_id like 'team-west-%' and active>0 and draft->'measures'->0->>'id'='total' order by created_at desc limit 1`;
  assert.ok(m);
  const [other] =
    await db`select id from ont_models where space_id=${m.space_id.replace("west", "east")} and active>0 limit 1`;
  assert.ok(other);
  assert.equal(
    await fetch(origin).then(
      () => true,
      () => false,
    ),
    false,
  );
  await db`insert into ont_members(space_id,subject,roles,models,sources,denied) values(${m.space_id},${subject},'["agent"]',${db.json([m.id])},'[]','[]')`;
  app = spawn(process.execPath, ["server.js"], {
    cwd: "apps/busabase/.next/standalone/apps/busabase",
    windowsHide: true,
    env: {
      ...process.env,
      PG_DATABASE_URL: pg.href,
      STORAGE_URL: bucket.href,
      PORT: "15438",
      HOSTNAME: "127.0.0.1",
      ONTOLOGY_LOCAL: "0",
      ONTOLOGY_TEAM: "1",
      ONTOLOGY_ORIGIN: origin,
      ONTOLOGY_MCP_TOKEN: token,
      ONTOLOGY_MCP_MODELS: [m.id, other.id].join(","),
      ONTOLOGY_MCP_SUBJECT: subject,
      ONTOLOGY_MCP_SPACE: m.space_id,
      ONTOLOGY_CONNECTIONS: "[]",
    },
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    await delay(250);
    assert.equal(app.exitCode, null);
    if (
      await fetch(origin + "/ontology").then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
  }
  const rpc = async (id, name = "run_metric", auth = token) => {
    const reply = await fetch(origin + "/api/ontology/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer " + auth },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: { id, question: "总价" } },
      }),
    });
    if (auth !== token) {
      assert.equal(reply.status, 401);
      return;
    }
    assert.equal(reply.status, 200);
    return reply.json();
  };
  await rpc(m.id, "run_metric", "invalid");
  const result = await rpc(m.id);
  assert.ok(result.result, JSON.stringify(result));
  const value = JSON.parse(result.result.content[0].text).value;
  assert.equal(value, 101);
  assert.ok((await rpc(other.id)).error);
  assert.ok((await rpc(m.id, "write")).error);
  await db`update ont_members set roles='[]',revision=revision+1 where subject=${subject} and space_id=${m.space_id}`;
  assert.ok((await rpc(m.id)).error);
  writeFileSync(
    ".tmp/evidence/release/agent.json",
    JSON.stringify(
      {
        build,
        at: new Date(),
        value,
        checks: [
          "invalid credential denied",
          "scoped query matched Web",
          "foreign space denied",
          "write rejected",
          "service identity revocation",
        ],
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS team service credential, scoped value 101, foreign space, write + revocation denied",
  );
} finally {
  if (app && app.exitCode === null) {
    const done = once(app, "exit");
    app.kill();
    await done;
  }
  await db`delete from ont_members where subject=${subject} and space_id like 'team-west-%'`;
  await db.end();
}
