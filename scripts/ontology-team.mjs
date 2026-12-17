import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import postgres from "postgres";

const sidecar = process.env.BUSABASE_DESKTOP_DEV_SIDECAR === "1";
const pg = new URL(process.env.PG_DATABASE_URL),
  bucket = new URL(process.env.STORAGE_URL);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(bucket.host, "127.0.0.1:19000");
pg.pathname = "/ontology_test_mvp";
bucket.pathname = "/ontology-mvp-test";
const db = postgres(pg.href, { max: 2 });
const id = randomUUID().slice(0, 8),
  out = sidecar ? ".tmp/evidence/priority/" : ".tmp/evidence/release/",
  realm = "qa" + id;
const keycloak = "ont-kc-" + id,
  origin = "http://127.0.0.1:15427",
  issuer = "http://127.0.0.1:15428/realms/" + realm;
const west = "team-west-" + id,
  east = "team-east-" + id;
const people = ["editor", "reviewer", "reader"].map((username) => ({
  id: randomUUID(),
  username,
  email: username + "@example.invalid",
  firstName: username,
  lastName: "QA",
  enabled: true,
  emailVerified: true,
  credentials: [{ type: "password", value: randomUUID(), temporary: false }],
}));
const [editor, reviewer, reader] = people;
const grant = (user, space, roles, models = ["*"], sources = ["*"]) => ({
  subject: user.id,
  space,
  roles,
  models,
  sources,
  denied: [],
});
const accounts = [
  grant(editor, west, ["admin", "modeler", "reviewer", "record", "source", "export"]),
  grant(editor, east, ["modeler", "record", "source"]),
  grant(reviewer, west, ["reviewer"]),
  grant(reviewer, east, ["reviewer"]),
  grant(reader, west, ["reader"], ["*"], []),
];
const fixture = resolve(".tmp", realm + "-realm.json");
mkdirSync(out, { recursive: true });
const log = out + "team.txt";
writeFileSync(
  log,
  "Build " +
    readFileSync("apps/busabase/" + (sidecar ? ".next-desktop" : ".next") + "/BUILD_ID", "utf8").trim() +
    " · " +
    new Date().toISOString() +
    "\n",
);
const pass = (s) => {
  console.log("PASS", s);
  appendFileSync(log, "PASS " + s + "\n");
};
const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8", windowsHide: true, timeout: 90000 }).trim();
let app,
  browser,
  started = false;
const ready = async (url) => {
  for (let i = 0; i < 120; i++) {
    if (
      await fetch(url, { signal: AbortSignal.timeout(2000) }).then(
        (r) => r.ok,
        () => false,
      )
    )
      return;
    await delay(750);
  }
  throw Error("Startup timeout " + url);
};
const login = async (user, space) => {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 940 } });
  const p = await ctx.newPage();
  p.setDefaultTimeout(18000);
  await p.goto(origin + "/ontology");
  await p.getByLabel("团队空间").fill(space);
  await p.getByRole("button", { name: "团队登录" }).click();
  await p.locator("#username").fill(user.username);
  await p.locator("#password").fill(user.credentials[0].value);
  await p.locator("#kc-login").click();
  await p.waitForURL(origin + "/ontology**");
  const me = await (await ctx.request.get(origin + "/api/ontology/auth?me=1")).json();
  assert.equal(me.subject, user.id, "OIDC code flow failed");
  assert.equal(me.space, space);
  await p.getByRole("heading", { name: "本体库", exact: true }).waitFor();
  return {
    p,
    ctx,
    call: async (action, params = {}, status = 200) => {
      const response = await ctx.request.post(origin + "/api/ontology", {
        headers: { "x-ontology": "workbench", origin },
        data: { action, ...params },
      });
      const d = await response.json();
      assert.equal(response.status(), status, action + " " + response.status() + " " + d.error);
      return d;
    },
  };
};
try {
  for (const port of [15427, 15428])
    assert.equal(
      await fetch("http://127.0.0.1:" + port).then(
        () => true,
        () => false,
      ),
      false,
    );
  writeFileSync(
    fixture,
    JSON.stringify({
      realm,
      enabled: true,
      sslRequired: "none",
      accessTokenLifespan: 900,
      users: people,
      clients: [
        {
          clientId: "ontology",
          publicClient: true,
          standardFlowEnabled: true,
          redirectUris: [origin + "/api/ontology/auth"],
          attributes: { "pkce.code.challenge.method": "S256" },
        },
      ],
    }),
    { mode: 0o600, flag: "wx" },
  );
  docker(
    "run",
    "-d",
    "--name",
    keycloak,
    "-p",
    "127.0.0.1:15428:8080",
    "--mount",
    "type=bind,source=" +
      fixture +
      ",target=/opt/keycloak/data/import/" +
      realm +
      "-realm.json,readonly",
    "quay.io/keycloak/keycloak:26.4.7",
    "start-dev",
    "--import-realm",
    "--hostname=http://127.0.0.1:15428",
  );
  started = true;
  const fd = openSync(".tmp/team-server.log", "a");
  app = spawn(
    process.execPath,
    ["../../node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "-p", "15427"],
    {
      cwd: "apps/busabase",
      windowsHide: true,
      env: {
        ...process.env,
        ONTOLOGY_LOCAL: "0",
        ONTOLOGY_TEAM: "1",
        ONTOLOGY_AI_MODEL:"qwen2.5:3b",
        ONTOLOGY_ISSUER: issuer,
        ONTOLOGY_ORIGIN: origin,
        ONTOLOGY_CLIENT: "ontology",
        ONTOLOGY_BOOTSTRAP: JSON.stringify(accounts),
        PG_DATABASE_URL: pg.href,
        STORAGE_URL: bucket.href,
        ONTOLOGY_CONNECTIONS: JSON.stringify([west,east].map(space=>({
          id:"directory-"+space, kind:"auto", spaces:[space], scopes:["db-"+space],
          endpoint:"http://127.0.0.1:1",credentialRef:"ONTOLOGY_SOURCE_QA",
        }))),
        ONTOLOGY_SOURCE_QA: randomUUID(),
      },
      stdio: ["ignore", fd, fd],
    },
  );
  closeSync(fd);
  await ready(origin + "/ontology");
  await ready(issuer + "/.well-known/openid-configuration");
  browser = await chromium.launch({ channel: "msedge" });
  const anonymous = await fetch(origin + "/api/ontology", {
    method: "POST",
    headers: { origin, "x-ontology": "workbench", "Content-Type": "application/json" },
    body: JSON.stringify({ action: "list" }),
  });
  assert.equal(anonymous.status, 401);
  const a = await login(editor, west),
    b = await login(reviewer, west),
    c = await login(reader, west),
    d = await login(editor, east),
    e = await login(reviewer, east);
  pass(
    "Keycloak 26.4.7 authorization code + PKCE, Edge five independent sessions, three accounts, two spaces, anonymous request denied",
  );
  const draft = {
    concepts: [
      {
        id: "equipment",
        label: "设备",
        props: [
          { id: "serial", label: "编号", kind: "text", key: true, required: true },
          { id: "price", label: "价格", kind: "number", required: true, key: false },
        ],
      },
    ],
    relations: [
      {
        id: "linked",
        label: "关联",
        inverse: "反向",
        from: "equipment",
        to: "equipment",
        many: true,
        min: 0,
        self: true,
      },
    ],
    measures: [
      { id: "total", concept: "equipment", field: "price", label: "总价", fn: "sum", unit: "元" },
    ],
  };
  async function prepare(actor, other, price) {
    const { id } = await actor.call("create", { name: "设备台账", draft });
    const { revision } = await actor.call("provision", { id, revision: 1 });
    const rejected = await actor.call("submit", { id, revision });
    await actor.call("reject",{id,revision,cr:rejected.cr,message:"自审"},403);
    await other.call("reject",{id,revision,cr:rejected.cr,message:"核实价格口径"});
    const returned = await actor.call("get",{id});
    const decision=returned.decisions.find(d=>d.cr===rejected.cr);
    assert.ok(decision.actor&&decision.submittedBy&&decision.actor!==decision.submittedBy);
    assert.equal(decision.reason,"核实价格口径");
    const next=returned.model.revision;
    const { cr } = await actor.call("submit", { id, revision:next });
    await actor.call("publish", { id, revision:next, cr }, 403);
    await other.call("publish", { id, revision:next, cr });
    const published=await other.call("get",{id});
    assert.equal(published.history[0].reviewer,decision.actor);
    assert.equal(published.history[0].cr,cr);
    assert.deepEqual(await other.call("ai-history",{id,version:1}),[]);
    const row = await actor.call("write", {
      id,
      concept: "equipment",
      version: 1,
      values: { serial: "A001", price },
    });
    assert.ok(row.materialized);
    return { id, row: row.id };
  }
  const left = await prepare(a, b, 101),
    right = await prepare(d, e, 202);
  // The directory contains the 100 most recent events per space. Verify the
  // decision before the following access checks can push it off the page.
  const approvals=await a.call("team-list");
  assert.ok(approvals.events.some(x=>x.action==="publish"&&x.decision==="deny"));
  assert.ok(approvals.events.some(x=>x.action==="reject"&&x.decision==="deny"));
  pass("M11-09 two spaces: distinct submitter and rejection actor, resubmission and version reviewer verified");
  const model = { id: left.id };
  assert.deepEqual((await a.call("sources", model)).registry.map(x=>x.id),["directory-"+west]);
  assert.deepEqual((await d.call("sources", {id:right.id})).registry.map(x=>x.id),["directory-"+east]);
  await a.call("auto-databases",{...model,profile:"directory-"+east},409);
  await b.call("export-draft",model,403);
  const exported = JSON.parse((await a.call("export-draft",model)).data);
  assert.equal(exported.concepts[0].base,"");
  assert.deepEqual(exported.concepts[0].mapping,{});
  await b.p.goto(origin + "/ontology?node=" + left.id);
  await b.p.getByRole("heading",{name:"审阅与版本"}).waitFor();
  assert.equal(await b.p.getByRole("button",{name:"导出草稿"}).count(),0);
  await a.p.goto(origin + "/ontology?node=" + left.id);
  await a.p.getByRole("button",{name:"导出草稿"}).waitFor();
  pass("P0/P1 workspace connector isolation, export policy and draft projection in Edge");
  const instance={...model,version:1,concept:"equipment"};
  for (const action of ["wk-documents","wk-chunks","wk-preview","ai-recheck","wk-sync-start","wk-sync-step","wk-sync-cancel","wk-sync-status","wk-sync-retry","wk-sync-impact","wk-sync-apply"])
    await c.call(action, model, 403);
  const firstPage=await c.call("instance-page",instance);
  assert.equal(firstPage.total,1);
  assert.equal(firstPage.metrics.total,101);
  await c.p.goto(origin+"/ontology?node="+left.id+"&step=9");
  await c.p.locator(".ov-app tbody").filter({hasText:"A001"}).waitFor();
  assert.ok(await c.p.getByRole("button",{name:"新增实例",exact:true}).isDisabled());
  await c.p.locator(".ov-app tbody button").first().click();
  assert.ok(await c.p.getByRole("button",{name:"保存实例",exact:true}).isDisabled());
  await c.p.getByRole("button",{name:"查看关系图谱",exact:true}).click();
  await c.p.locator(".ox aside h3").filter({hasText:"A001"}).waitFor();
  await c.call("write",{...instance,row:left.row,head:firstPage.rows[0].head,values:{price:103}},403);
  pass("M17/M18 reader navigates to graph, create and save disabled, write API rejected");
  await d.call("instance-page",instance,404);
  assert.equal((await a.call("list")).models.length, 1);
  assert.equal((await c.call("query-ask", { ...model, question: "总价" })).value, 101);
  assert.equal((await d.call("query-ask", { id: right.id, question: "总价" })).value, 202);
  await d.call("get", model, 404);
  await c.call("save", model, 403);
  for(const action of ["wk-sync-clock","wk-sync-tick","wk-sync-schedule","pg-controls","pg-grant"]){
    await c.call(action,model,403);
    await b.call(action,model,403);
  }
  pass("M14 reader and reviewer denied schedule and PostgreSQL authorization changes");
  await c.call("export-model", model, 403);
  for (const action of ["base-page","ai-context","ai-preview","ai-history","ai-queue","ai-step","ai-jobs","ai-result","ai-retry","ai-cancel"])
    await c.call(action, model, 403);
  await b.call("ai-preview", model, 403);
  assert.deepEqual(await b.call("ai-history",model),[]);
  if(process.env.ONTOLOGY_M13_QA==="1"){
    const startedAt=Date.now();
    const sample=await a.call("create",{name:"库存审批 "+id});
    const target={id:sample.id};
    const document=await a.call("doc-create",{...target,name:"库存规范",data:"库存明细按库存编号唯一标识。库存明细数量必填。指标库存总量定义为库存明细数量的合计。"});
    const ref=await a.call("source-add",{...target,name:"库存规范",config:{kind:"doc",doc:document.doc}});
    const evidence=await a.call("ai-context",{...target,evidence:{source:ref.source,start:0}});
    const generated=await a.call("ai-preview",{...target,revision:1,consent:true,goal:"只建立库存明细一个对象，库存编号为文本业务键，数量为必填数值属性。指标库存总量对数量求和。没有关系。",documents:[{source:ref.source,start:0,fingerprint:evidence.fingerprint}]});
    const object=generated.report.model.concepts.find(o=>o.label==="库存明细");
    const key=object.props.find(p=>p.key);
    const qty=object.props.find(p=>p.label==="数量");
    assert.equal(qty.kind,"number");
    const accepted=await a.call("import-apply",{...target,revision:1,run:generated.run,selected:generated.changes.filter(d=>d.state==="add").map(d=>d.path)});
    const bound=await a.call("provision",{...target,revision:accepted.revision});
    const review=await a.call("submit",{...target,revision:bound.revision});
    await a.call("publish",{...target,revision:bound.revision,cr:review.cr},403);
    await b.p.goto(origin+"/ontology?node="+sample.id);
    await b.p.getByText("AI 建模依据与采纳记录",{exact:true}).click();
    await b.p.getByRole("button",{name:"回查建模原文",exact:true}).click();
    await b.p.locator(".oi-quote").filter({hasText:"库存明细数量必填"}).waitFor();
    b.p.once("dialog",dialog=>dialog.accept());
    await b.p.getByRole("button",{name:"确认并发布",exact:true}).click();
    await b.p.getByText("v1 已发布",{exact:true}).first().waitFor();
    const history=await b.call("ai-history",{...target,version:1});
    assert.equal(history[0].run,generated.run);
    assert.equal((await b.call("get",target)).history[0].reviewer,reviewer.id);
    await a.call("write",{...target,version:1,concept:object.id,values:{[key.id]:"K01",[qty.id]:12}});
    await c.p.goto(origin+"/ontology?open="+sample.namespace+"&questions=1");
    await c.p.getByLabel("业务问题").fill("库存总量");
    await c.p.getByRole("button",{name:"生成计划",exact:true}).click();
    await c.p.getByRole("button",{name:"执行计划",exact:true}).click();
    await c.p.locator(".oq-value").filter({hasText:"12"}).waitFor();
    await c.p.getByText(/核对记录 · 库存明细/).first().click();
    await c.p.getByText("数量 · 12",{exact:true}).waitFor();
    await c.call("ai-history",{...target,version:1},403);
    await c.p.screenshot({path:out+"m13-reader.png",fullPage:true});
    pass("M13 team inventory, blank draft, approved document input to Ollama, separate reviewer readback and publish, reader query and record check = 12 in "+(Date.now()-startedAt)+"ms");
  }
  const asset = await a.call("file", {
    ...model,
    name: "trace.txt",
    data: Buffer.from("west private").toString("base64"),
  });
  await c.call("download", { ...model, asset: asset.id }, 403);
  await d.call("download", { id: right.id, asset: asset.id }, 409);
  assert.ok((await a.call("download", { ...model, asset: asset.id })).data);
  pass(
    "T36/T37/T46 self approval blocked, independent publish, same business key isolated, scoped totals 101 and 202, attachment + export policy",
  );
  const auth = await a.call("team-list");
  const r = auth.people.find((x) => x.subject === reader.id);
  const author = auth.people.find((x) => x.subject === reviewer.id);
  await a.call("team-grant", { ...author, roles: ["modeler", "reviewer"], sources: ["*"] });
  const operator = await login(reviewer, west);
  const { doc } = await a.call("doc-create", { ...model, name: "工单", data: "A001 关联 A001。" });
  const { source } = await a.call("source-add", {
    ...model,
    name: "测试文档",
    config: { kind: "doc", doc },
  });
  const queuedForWorker = await operator.call("extract-run", {
    ...model,source,version:1,template:{predicates:["linked"]},key:randomUUID()
  });
  const workerOnce=(space)=>execFileSync(process.execPath,[
    "--conditions=react-server","--import","tsx","scripts/ontology-worker.mts","--once","--space="+space,"--model="+left.id
  ],{encoding:"utf8",windowsHide:true,timeout:90000,env:{
    ...process.env,PG_DATABASE_URL:pg.href,STORAGE_URL:bucket.href,
    ONTOLOGY_LOCAL:"0",ONTOLOGY_TEAM:"1",ONTOLOGY_CONNECTIONS:"[]"
  }}).trim();
  assert.equal(workerOnce(east),"extraction idle");
  assert.equal(workerOnce(west),"extraction done");
  assert.equal((await db`select checkpoint from ont_jobs where id=${queuedForWorker.id}`)[0].checkpoint,1);
  pass("M9 team worker does not borrow cross-space identity, authorized owner advances the checkpoint");
  const job = await operator.call("extract-run", {
    ...model,
    source,
    template: { predicates: ["linked"] },
    version: 1,
    key: randomUUID(),
  });
  assert.equal(job.state, "queued");
  assert.ok((await operator.call("download", { ...model, asset: asset.id })).data);
  await a.call("team-grant", {
    ...author,
    revision: author.revision + 1,
    roles: ["modeler", "reviewer"],
    sources: [],
  });
  await operator.call("job-step", { ...model, job: job.id }, 401);
  const [cancelled] = await db`select state,checkpoint from ont_jobs where id=${job.id}`;
  assert.equal(cancelled.state, "cancelled");
  assert.equal(cancelled.checkpoint, 0);
  assert.equal(workerOnce(west),"extraction idle");
  const limited = await login(reviewer, west);
  for (const action of ["wk-documents","wk-chunks","wk-preview","ai-recheck","wk-sync-start","wk-sync-step","wk-sync-cancel","wk-sync-status","wk-sync-retry","wk-sync-impact","wk-sync-apply"])
    await limited.call(action, model, 403);
  pass("M11 document, chunk, preview and adoption recheck denied for reader and source-restricted modeler");
  for (const action of ["base-page","ai-context","ai-preview","ai-history","ai-queue","ai-step","ai-jobs","ai-result","ai-retry","ai-cancel"])
    await limited.call(action, model, 403);
  pass("M9/M10 reader and source-restricted roles denied; reviewer can inspect history but cannot generate");
  await limited.call("download", { ...model, asset: asset.id }, 403);
  await limited.call(
    "extract-preview",
    { ...model, source, version: 1, template: { predicates: ["linked"] } },
    403,
  );
  assert.equal((await limited.call("sources", model)).connections.length, 0);
  await limited.p.goto(origin + "/ontology/integrations");
  await limited.p.getByText("需要来源管理权限才能配置连接。").waitFor();
  await a.p.goto(origin + "/ontology/integrations?node=" + left.id);
  await a.p.getByRole("heading", { name: "第三方集成" }).waitFor();
  assert.equal(await a.p.getByLabel("访问凭据").count(), 0);
  await a.p.goto(origin + "/ontology");
  pass(
    "T38/T46 queued task cancelled at checkpoint zero, prior attachment and source access denied after revocation, connection hub role boundary",
  );
  const plan = await c.call("query-plan", { ...model, question: "总价" });
  const startQuery=await c.call("query-ask",{...model,question:"总价"});
  const follow={question:"按编号分组",previous:{trace:startQuery.trace,signature:startQuery.signature}};
  await a.call("query-plan",{...model,...follow},409);
  await e.call("query-plan",{id:right.id,...follow},409);
  await a.call("team-grant", { ...r, denied: [left.row] });
  await c.call("get", model, 401);
  const renewed = await login(reader, west);
  await renewed.call("query-plan",{...model,...follow},409);
  pass("M12-09 rejects other actor, space and changed access revision");
  const maskedPage=await renewed.call("instance-page",instance);
  assert.equal(maskedPage.total,0);
  assert.equal(maskedPage.metrics.total,null);
  assert.deepEqual((await renewed.call("instance-page",{...instance,refs:[left.row]})).rows,[]);
  assert.equal((await renewed.call("get", model)).live.rows.length, 0);
  await renewed.call(
    "query-execute",
    { ...model, trace: plan.trace, signature: plan.signature },
    409,
  );
  await a.call("team-grant", { ...r, revision: r.revision + 1, denied: ["price"] });
  const restricted = await login(reader, west);
  const masked=await restricted.call("instance-page",{...instance,refs:[left.row]});
  assert.equal(masked.rows.length,1);
  assert.ok(!JSON.stringify(masked).includes("price"));
  await restricted.p.goto(origin+"/ontology?node="+left.id+"&step=9");
  await restricted.p.locator(".ov-app tbody").filter({hasText:"A001"}).waitFor();
  assert.doesNotMatch(await restricted.p.locator(".ov-app").innerText(),/价格|总价|101/);
  await restricted.p.locator(".ov-app tbody button").first().click();
  await restricted.p.getByRole("button",{name:"查看关系图谱",exact:true}).click();
  await restricted.p.locator(".ox aside h3").filter({hasText:"A001"}).waitFor();
  assert.doesNotMatch(await restricted.p.locator(".ox aside").innerText(),/价格|总价|101/);
  pass("M17/M18 restricted column and metric hidden across app and graph");
  assert.equal((await restricted.call("instance-page",{...instance,search:"101"})).total,0);
  assert.equal((await restricted.call("instance-page",instance)).metrics.total,undefined);
  pass("M9 paged rows and aggregates honor tenant, denied row and denied column grants");
  assert.ok(!JSON.stringify((await restricted.call("get", model)).live).includes("price"));
  await restricted.call("query-ask", { ...model, question: "总价" }, 403);
  await restricted.call("query-plan",{...model,question:"总价",assist:true},403);
  await d.call("query-plan",{...model,question:"总价",assist:true},404);
  pass("M12 restricted column and other tenant rejected before assisted query planning");
  await a.call("team-grant", { ...r, revision: r.revision + 2, roles: [] });
  await restricted.call("list", {}, 401);
  const directory = await a.call("team-list");
  assert.ok(directory.events.some((x) => x.action === "team-grant"));
  await a.p.getByRole("button", { name: "成员与审计" }).click();
  await a.p.getByText("审计记录", { exact: true }).waitFor();
  await a.p.waitForTimeout(300);
  await a.p.screenshot({ path: out + "team.png", fullPage: true });
  await limited.p.goto(origin + "/ontology");
  await limited.p.getByRole("button", { name: "退出", exact: true }).click();
  await limited.p.getByRole("button", { name: "团队登录" }).waitFor();
  await limited.call("list", {}, 401);
  await db`update ont_sessions set expires=now()-interval '1 minute' where space_id=${east} and subject=${editor.id}`;
  await d.call("list", {}, 401);
  pass(
    "T38 row + column exclusion, revision invalidation, grant audit, logout, role withdrawal and expired session",
  );
} finally {
  await browser?.close();
  if (app && app.exitCode === null) {
    const done = once(app, "exit");
    app.kill();
    await done;
  }
  if (started) {
    try {
      docker("rm", "-f", keycloak);
    } catch {}
  }
  try {
    unlinkSync(fixture);
  } catch {}
  await db.end();
}
