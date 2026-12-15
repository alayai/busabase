import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import postgres from "postgres";

const pg = new URL(process.env.PG_DATABASE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
pg.pathname = "/ontology_test_mvp";
const db = postgres(pg.href, { max: 24, prepare: false, onnotice: () => {} });
const name = "perf_" + randomUUID().replaceAll("-", "");
const ns = db(name);
const quick = process.argv.includes("--quick");
const output = ".tmp/evidence/release";
mkdirSync(output, { recursive: true });
const report = {
  started: new Date(),
  level: "PostgreSQL indexed projection, no HTTP",
  instances: 100000,
  edges: 300000,
  clients: 20,
  warmup: quick ? 1 : 120,
  seconds: quick ? 3 : 600,
  rounds: [],
};
const save = () =>
  writeFileSync(output + (quick ? "/quick.json" : "/scale.json"), JSON.stringify(report, null, 2));
const percentile = (arr, q) => arr[Math.max(0, Math.ceil(q * arr.length) - 1)];
const summary = (arr) => {
  arr.sort((a, b) => a - b);
  return {
    samples: arr.length,
    p50: percentile(arr, 0.5),
    p95: percentile(arr, 0.95),
    max: arr.at(-1),
  };
};
async function sample(seconds) {
  const end = performance.now() + seconds * 1000;
  const page = [],
    paths = [];
  let errors = 0;
  await Promise.all(
    Array.from({ length: 20 }, async (_, i) => {
      let j = 0;
      while (performance.now() < end) {
        const k = (++j * 97 + i * 217) % 99950;
        try {
          let start = performance.now();
          const rows =
            await db`select id,label from ${ns}.entities where space='test' and model='load' and id>${k} order by id limit 50`;
          page.push(performance.now() - start);
          assert.equal(rows.length, 50);
          assert.equal(rows[0].id, k + 1);
          start = performance.now();
          const edges =
            await db`select distinct b.dst from ${ns}.edges a join ${ns}.edges b on a.space=b.space and a.model=b.model and a.dst=b.src where a.space='test' and a.model='load' and a.src=${k + 1} order by b.dst limit 200`;
          paths.push(performance.now() - start);
          assert.equal(edges.length, 6);
        } catch (e) {
          errors++;
          if (errors === 1) console.log(e.message);
        }
        await delay(100);
      }
    }),
  );
  return { page: summary(page), twoHop: summary(paths), errors };
}
let exists = false;
try {
  await db`create schema ${ns}`;
  exists = true;
  await db`create table ${ns}.entities(space text, model text, id integer, label text, generation integer default 1,primary key(space,model,id))`;
  await db`create table ${ns}.edges(space text,model text,src integer,dst integer,primary key(space,model,src,dst))`;
  await db`insert into ${ns}.entities(space,model,id,label) select 'test','load',i,'E'||i from generate_series(1,100000) i`;
  await db`insert into ${ns}.edges select 'test','load',i,(i+j-1)%100000+1 from generate_series(1,100000) i cross join unnest(array[1,17,113]) j`;
  await db`analyze ${ns}.entities`;
  await db`analyze ${ns}.edges`;
  const start = performance.now();
  await db`create table ${ns}.rebuilt(like ${ns}.entities including all)`;
  await db`insert into ${ns}.rebuilt select * from ${ns}.entities`;
  await db`update ${ns}.entities set generation=2 where id%101=0`;
  await db`insert into ${ns}.rebuilt select * from ${ns}.entities where generation>1 on conflict(space,model,id) do update set generation=excluded.generation`;
  const [dif] =
    await db`select count(*)::int as n from ((table ${ns}.rebuilt except table ${ns}.entities) union all (table ${ns}.entities except table ${ns}.rebuilt)) x`;
  assert.equal(dif.n, 0);
  report.rebuildMs = performance.now() - start;
  report.incrementalDifferences = dif.n;
  save();
  console.log("ready", name, report.rebuildMs);
  for (let i = 0; i < 3; i++) {
    await sample(report.warmup);
    const result = await sample(report.seconds);
    report.rounds.push(result);
    save();
    console.log(JSON.stringify(result));
  }
  report.finished = new Date();
  save();
  for (const r of report.rounds)
    assert.ok(r.errors === 0 && r.page.p95 < 500 && r.twoHop.p95 < 1500);
} finally {
  if (exists) {
    await db`drop table if exists ${ns}.rebuilt,${ns}.edges,${ns}.entities`;
    await db`drop schema ${ns}`;
  }
  await db.end();
}
