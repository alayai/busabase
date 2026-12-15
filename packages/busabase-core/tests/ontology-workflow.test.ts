import { expect, it } from "vitest";
import type { Model } from "../src/domains/ontology/model";
import { handle } from "../src/domains/ontology/service";
import {
  createRecordForWorkflow,
  updateRecordForWorkflow,
} from "../src/domains/workflow/logic/run-service";

// Explicit opt-in for the real integration database. No application workspace writes.
it.skipIf(!process.env.ONTOLOGY_WORKFLOW_QA)(
  "enforces published ontology constraints during native workflow steps",
  async () => {
    expect(new URL(process.env.PG_DATABASE_URL ?? "").pathname).toBe("/ontology_test_mvp");
    expect(new URL(process.env.STORAGE_URL ?? "").pathname).toBe("/ontology-mvp-test");
    const { id } = (await handle({
      action: "create",
      name: "自动化约束验证",
      draft: {
        concepts: [
          {
            id: "machine",
            label: "机床",
            props: [{ id: "code", key: true, required: true, kind: "text", label: "设备号" }],
          },
        ],
        relations: [],
      },
    })) as { id: string };
    const { draft, revision } = (await handle({ action: "provision", id, revision: 1 })) as {
      draft: Model;
      revision: number;
    };
    const { cr } = (await handle({ action: "submit", id, revision })) as { cr: string };
    await handle({ action: "publish", id, revision, cr });
    const source = draft.concepts[0].base;
    await createRecordForWorkflow(source, { code: "A01" }, "test create");
    const second = (await handle({
      action: "write",
      id,
      version: 1,
      concept: "machine",
      values: { code: "B01" },
    })) as { id: string };
    await expect(
      createRecordForWorkflow(source, { code: "A01" }, "test duplicate"),
    ).rejects.toThrow("业务键重复");
    await expect(
      updateRecordForWorkflow(second.id, { code: "A01" }, "test duplicate update"),
    ).rejects.toThrow("业务键重复");
    const result = (await handle({ action: "get", id })) as {
      live: { rows: { values: { code: string } }[] };
      model: { revision: number };
    };
    expect(result.live.rows.map((r) => r.values.code).sort()).toEqual(["A01", "B01"]);
    await handle({ action: "archive", id, revision: result.model.revision });
  },
  45000,
);
