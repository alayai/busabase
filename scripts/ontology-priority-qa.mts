import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { closeDb, getDb } from "../packages/busabase-core/src/db/index.ts";
import { handle } from "../packages/busabase-core/src/domains/ontology/service.ts";
import {
  member,
  teamRequest,
  bootstrap,
  TeamError,
} from "../packages/busabase-core/src/domains/ontology/team.ts";
import { dispatchExtraction } from "../packages/busabase-core/src/domains/ontology/worker.ts";
import { enforceBindings } from "../packages/busabase-core/src/domains/ontology/merge.ts";
import { runWithBusabaseContext } from "../packages/busabase-core/src/context.ts";
import { sql } from "drizzle-orm";

const pg = new URL(process.env.PG_DATABASE_URL!);
const bucket = new URL(process.env.STORAGE_URL!);
assert.equal(pg.host, "127.0.0.1:15432");
assert.equal(pg.pathname, "/ontology_test_mvp");
assert.equal(bucket.host, "127.0.0.1:19000");
assert.equal(bucket.pathname, "/ontology-mvp-test");
const db = postgres(pg.href, { max: 2, onnotice() {} });
const tag = randomUUID().slice(0, 8);
const west = "team-fix-w-" + tag,
  east = "team-fix-e-" + tag;
const operator = "operator-" + tag,
  reviewer = "reviewer-" + tag,
  restricted = "limited-" + tag,
  editor = "editor-" + tag;
const profile = (space: string, kind: string) => ({
  id: kind + "-" + space,
  kind,
  spaces: [space],
  scopes: ["resource-" + space],
  endpoint: "http://127.0.0.1:1",
  credentialRef: "ONTOLOGY_SOURCE_TEST",
});
const grant = (subject: string, space: string, roles: string[], sources = ["*"]) => ({
  space,
  subject,
  roles,
  sources,
  models: ["*"],
  denied: [],
});
const roles = ["admin", "modeler", "record", "source", "export"];
Object.assign(process.env, {
  ONTOLOGY_TEAM: "1",
  ONTOLOGY_LOCAL: "0",
  ONTOLOGY_READ_ONLY: "0",
  ONTOLOGY_SOURCE_TEST: randomUUID(),
  ONTOLOGY_CONNECTION_KEY: randomUUID(),
  ONTOLOGY_AI_MODEL: "qa-queue-only",
  ONTOLOGY_CONNECTIONS: JSON.stringify([
    ...[west, east].flatMap((s) => ["auto", "weknora"].map((k) => profile(s, k))),
    { ...profile(west, "auto"), id: "unscoped", spaces: undefined },
  ]),
  ONTOLOGY_BOOTSTRAP: JSON.stringify([
    grant(operator, west, roles),
    grant(operator, east, roles),
    grant(reviewer, west, ["reviewer"]),
    grant(restricted, west, ["reviewer", "modeler"], []),
    grant(editor, west, ["modeler"]),
  ]),
});
async function act(
  subject: string,
  action: string,
  args: Record<string, unknown> = {},
  space = west,
): Promise<any> {
  const body = { action, ...args };
  return teamRequest(await member(subject, space), body, () => handle(body));
}
const denied = (err: unknown) => err instanceof TeamError && err.status === 403;
const prop = (id: string, kind = "text", key = false) => ({
  id,
  label: id,
  kind,
  key,
  required: true,
});
const definition = {
  concepts: [
    { id: "baseclass", label: "业务对象", abstract: true, props: [prop("region")] },
    { id: "supplier", label: "供应商", parent: "baseclass", props: [prop("serial", "text", true)] },
    {
      id: "orders",
      label: "订单",
      parent: "baseclass",
      props: [prop("code", "text", true), prop("amount", "number")],
    },
  ],
  relations: [
    {
      id: "seller",
      label: "供应",
      inverse: "订单明细",
      from: "orders",
      to: "supplier",
      min: 1,
      many: false,
    },
  ],
  measures: [{ id: "total", label: "合计", concept: "orders", field: "amount", fn: "sum" }],
};
try {
  await bootstrap();
  await act(operator, "list");
  await act(operator, "list", {}, east);
  const { id } = await act(operator, "create", { name: "权限联调", draft: definition });
  const other = await act(operator, "create", { name: "东区", draft: definition }, east);
  for (const [space, model] of [
    [west, id],
    [east, other.id],
  ]) {
    const { registry } = await act(operator, "sources", { id: model }, space);
    assert.deepEqual(registry.map((r: any) => r.id).sort(), ["auto-" + space, "weknora-" + space]);
  }
  await assert.rejects(
    act(operator, "auto-databases", { id, profile: "auto-" + east }),
    /SCOPE_DENIED/,
  );
  await assert.rejects(
    act(operator, "source-add", {
      id,
      name: "跨区",
      config: { kind: "weknora", profile: "weknora-" + east, kb: "resource-" + east },
    }),
    /SCOPE_DENIED/,
  );
  const { source } = await act(operator, "source-add", {
    id,
    name: "same",
    config: { kind: "weknora", profile: "weknora-" + west, kb: "resource-" + west },
  });
  await act(operator, "source-toggle", { id, source, disabled: true });
  const hidden = await act(operator, "sources", { id });
  assert.equal(hidden.connections.find((c: any) => c.id === source)?.ready, false);
  await act(operator, "source-toggle", { id, source, disabled: false });
  const previous = process.env.ONTOLOGY_CONNECTIONS;
  process.env.ONTOLOGY_CONNECTIONS = JSON.stringify([profile(east, "weknora")]);
  await assert.rejects(act(operator, "source-probe", { id, source }), /SCOPE_DENIED/);
  assert.deepEqual((await act(operator, "sources", { id })).connections, []);
  process.env.ONTOLOGY_CONNECTIONS = previous;
  console.log("PASS workspace isolation and revoked profile");

  const draftModel = await act(operator, "provision", { id, revision: 1 });
  const draft = draftModel.draft;
  const supplier = draft.concepts.find((c: any) => c.id === "supplier");
  supplier.strict = false;
  const file = await act(operator, "file", {
    id,
    name: "private-" + tag + ".txt",
    data: Buffer.from("test only " + tag).toString("base64"),
  });
  const uploaded = (await act(operator, "get", { id })).assets.find((a: any) => a.id === file.id);
  draft.attachments = [{ id: file.id, name: uploaded.name, sha: uploaded.sha }];
  const { revision } = await act(operator, "save", { id, revision: draftModel.revision, draft });
  const { cr } = await act(operator, "submit", { id, revision });
  await act(reviewer, "publish", { id, revision, cr });
  const view = await act(restricted, "get", { id });
  for (const secret of [file.id, uploaded.name, uploaded.sha])
    assert(!JSON.stringify(view).includes(secret));
  await assert.rejects(
    act(restricted, "save", { id, revision: view.model.revision, draft: view.model.draft }),
    denied,
  );
  await assert.rejects(act(restricted, "download", { id, asset: file.id }), denied);
  await assert.rejects(act(reviewer, "export-draft", { id }), denied);
  await assert.rejects(act(reviewer, "export-model", { id }), denied);
  for (const action of ["export-draft", "export-model"]) {
    const result = await act(operator, action, { id });
    assert(!result.data.includes(file.id) && !result.data.includes(supplier.base));
  }
  console.log("PASS attachment projection and draft/published export boundaries");
  const s = await act(operator, "write", {
    id,
    version: 1,
    concept: "supplier",
    values: { serial: "S1", region: "North" },
  });
  for (const [code, region, amount] of [
    ["O1", "South", 20],
    ["O2", "North", 33],
  ]) {
    await act(operator, "write", {
      id,
      version: 1,
      concept: "orders",
      values: { code, amount, region, seller: s.id },
    });
  }
  const intent = {
    metric: "total",
    group: "region",
    filters: [{ field: "region", value: "South" }],
  };
  const sqlResult = await act(operator, "query-ask", { id, intent });
  const mem = await act(operator, "query-ask", { id, intent: { ...intent, evidence: true } });
  assert.equal(sqlResult.engine, "postgres");
  assert.equal(mem.engine, "model");
  assert.equal(sqlResult.value, 20);
  assert.equal(mem.value, 20);
  assert.deepEqual(mem.groups, sqlResult.groups);
  console.log("PASS inherited-field grouping and filtering agree in both engines");
  await runWithBusabaseContext(
    { spaceId: west, actorId: operator, permissionLevel: "write" },
    async () => {
      const d = await getDb();
      await assert.rejects(
        d.transaction(async (tx) => {
          await tx.execute(sql`update busabase_records set archived_at=now() where id=${s.id}`);
          await enforceBindings(tx as any, supplier.base);
          throw Error("accepted orphan");
        }),
        /本体强约束/,
      );
      await assert.rejects(
        d.transaction(async (tx) => {
          await tx.execute(
            sql`update busabase_bases set archived_at=now() where id=${supplier.base}`,
          );
          await enforceBindings(tx as any, supplier.base);
          throw Error("accepted missing target table");
        }),
        /本体强约束/,
      );
    },
  );
  assert.equal(
    (await db`select archived_at from busabase_records where id=${s.id}`)[0].archived_at,
    null,
  );
  console.log("PASS strict reference to monitored target blocks orphan and drift");

  const { id: race } = await act(editor, "create", { name: "撤权", draft: definition });
  const old = await member(editor, west);
  const change = { action: "save", id: race, revision: 1, draft: { ...definition, measures: [] } };
  await assert.rejects(
    teamRequest(old, change, async () => {
      const result = await handle(change);
      // Simulate another HTTP request on a separate pool connection. Otherwise
      // AsyncLocalStorage would nest this revocation in the draft transaction.
      await runWithBusabaseContext({}, () => act(operator, "team-grant", { ...old, roles: [] }));
      return result;
    }),
    denied,
  );
  const snapshot = await act(operator, "get", { id: race });
  const [revoked] =
    await db`select revision,roles from ont_members where space_id=${west} and subject=${editor}`;
  assert.equal(revoked.revision, old.revision + 1);
  assert.deepEqual(revoked.roles, []);
  const [audited] =
    await db`select decision from ont_audit where space_id=${west} and subject=${editor} and action='save' and resource=${race}`;
  assert.equal(audited.decision, "deny");
  assert.equal(snapshot.model.revision, 1);
  assert.equal(snapshot.model.draft.measures.length, 1);
  console.log("PASS grant revoked before commit rolled back the draft");

  const a = await act(operator, "create", { name: "归档", draft: definition });
  const queued = await act(operator, "ai-queue", {
    id: a.id,
    revision: 1,
    key: randomUUID(),
    goal: "设备",
    consent: true,
  });
  await act(operator, "archive", { id: a.id, revision: 1 });
  const [archived] = await db`select state,input from ont_jobs where id=${queued.id}`;
  assert.equal(archived.state, "cancelled");
  assert(!archived.input.sealed);
  const { doc } = await act(operator, "doc-create", { id, name: "QA", data: "O1 供应 S1。" });
  const document = await act(operator, "source-add", {
    id,
    name: "QA",
    config: { kind: "doc", doc },
  });
  const extraction = await act(operator, "extract-run", {
    id,
    source: document.source,
    version: 1,
    key: randomUUID(),
    template: { predicates: ["seller"] },
  });
  await db`update ont_jobs set state='queued',updated_at=now()-interval '1 day' where id=${queued.id}`;
  assert.equal(await dispatchExtraction(west), "done");
  assert.equal((await db`select state from ont_jobs where id=${extraction.id}`)[0].state, "done");
  await db`update ont_jobs set state='cancelled' where id=${queued.id}`;
  console.log("PASS archived task cancelled, stale queue head skipped, next extraction completed");
} finally {
  await db.end();
  await closeDb();
}
