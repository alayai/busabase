import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { LOCAL_SPACE_ID, runWithBusabaseContext } from "../src/context";
import { type Model, type Row, type Source, traverse } from "../src/domains/ontology/model";
import { handle } from "../src/domains/ontology/service";
import { grantNodePrincipal, revokeNodePrincipal } from "../src/logic/node-acl";

it.skipIf(!process.env.ONTOLOGY_WORKFLOW_QA)(
  "hides a private intermediate Base before returning ontology paths or counts",
  async () => {
    expect(new URL(process.env.PG_DATABASE_URL ?? "").pathname).toBe("/ontology_test_mvp");
    expect(new URL(process.env.STORAGE_URL ?? "").pathname).toBe("/ontology-mvp-test");
    const principalId = "ontology-view-" + randomUUID();
    const asMember = <T>(fn: () => Promise<T>) =>
      runWithBusabaseContext(
        {
          spaceId: LOCAL_SPACE_ID,
          actorId: principalId,
          isSpaceManager: false,
          permissionLevel: "read",
        },
        fn,
      );
    const { id } = (await handle({
      action: "create",
      name: "权限路径回归",
      draft: {
        concepts: ["client", "purchase", "item"].map((id) => ({
          id,
          label: id,
          props: [{ id: "p" + id, label: "编号", kind: "text", key: true, required: true }],
        })),
        relations: [
          {
            id: "buyer",
            label: "客户",
            from: "purchase",
            to: "client",
            inverse: "订单",
            min: 1,
            many: false,
          },
          {
            id: "part",
            label: "物料",
            from: "purchase",
            to: "item",
            inverse: "订单",
            min: 1,
            many: false,
          },
        ],
      },
    })) as { id: string };
    const { revision, draft } = (await handle({ action: "provision", id, revision: 1 })) as {
      revision: number;
      draft: Model;
    };
    const { cr } = (await handle({ action: "submit", id, revision })) as { cr: string };
    await handle({ action: "publish", id, revision, cr });
    const write = async (concept: string, values: Record<string, string>) =>
      ((await handle({ action: "write", id, concept, version: 1, values })) as { id: string }).id;
    const start = await write("client", { pclient: "C1" });
    const end = await write("item", { pitem: "P1" });
    const middle = await write("purchase", { ppurchase: "ORD1", buyer: start, part: end });
    const read = () =>
      handle({ action: "get", id }) as Promise<{
        live: { rows: Row[] };
        model: { revision: number };
        sources: Source[];
      }>;
    const owner = await read();
    const nodeIds = draft.concepts.map((c) => owner.sources.find((s) => s.id === c.base)!.nodeId);
    const grant = (nodeId: string, role: "read" | "write") =>
      grantNodePrincipal(nodeId, { principalId, principalType: "user", role }, "local-admin");
    try {
      await expect(asMember(read)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await grant(id, "write");
      await grant(nodeIds[0], "read");
      await grant(nodeIds[2], "read");
      const list = (await asMember(() => handle({ action: "list" }))) as { sources: Source[] };
      expect(list.sources.map((s) => s.nodeId)).toEqual(
        expect.arrayContaining([nodeIds[0], nodeIds[2]]),
      );
      expect(list.sources.map((s) => s.nodeId)).not.toContain(nodeIds[1]);
      await expect(asMember(read)).rejects.toMatchObject({ code: "NOT_FOUND" });
      await grant(nodeIds[1], "read");
      const granted = await asMember(read);
      const planned = (await asMember(() =>
        handle({ action: "query-plan", id, intent: { root: start } }),
      )) as { trace: string; signature: string };
      const execute = {
        action: "query-execute",
        id,
        trace: planned.trace,
        signature: planned.signature,
      };
      await expect(handle(execute)).rejects.toThrow();
      expect(traverse(draft, granted.live.rows, start, 2).steps.map((s) => s.id)).toEqual([
        middle,
        end,
      ]);
      await revokeNodePrincipal(nodeIds[1], "user", principalId, "local-admin");
      await expect(asMember(() => handle(execute))).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(asMember(read)).rejects.toMatchObject({ code: "NOT_FOUND" });
    } finally {
      for (const node of [id, nodeIds[0], nodeIds[2]])
        await revokeNodePrincipal(node, "user", principalId, "local-admin");
      await handle({ action: "archive", id, revision: owner.model.revision });
    }
  },
  45000,
);
