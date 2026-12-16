import { setTimeout as pause } from "node:timers/promises";
import { parseArgs } from "node:util";
import { closeDb } from "../packages/busabase-core/src/db/index.ts";
import { dispatchExtraction } from "../packages/busabase-core/src/domains/ontology/worker.ts";

const { values } = parseArgs({
  options: {
    once: { type: "boolean" },
    space: { type: "string" },
    model: { type: "string" },
  },
});
const space = values.space ?? "local";
if (
  !/^postgres(ql)?:/.test(process.env.PG_DATABASE_URL ?? "") ||
  !process.env.STORAGE_URL?.startsWith("s3:") ||
  process.env.ONTOLOGY_READ_ONLY === "1" ||
  (process.env.ONTOLOGY_TEAM === "1"
    ? !/^team-[a-z0-9-]{1,48}$/.test(space)
    : space !== "local" || process.env.ONTOLOGY_LOCAL !== "1")
) {
  console.error("Worker requires writable PostgreSQL, RustFS and an explicit authorized space");
  process.exitCode = 1;
} else {
  let stopping = false;
  process.once("SIGTERM", () => {
    stopping = true;
  });
  process.once("SIGINT", () => {
    stopping = true;
  });
  let failures = 0;
  try {
    do {
      try {
        const state = await dispatchExtraction(space, values.model);
        failures = 0;
        if (state !== "idle" || values.once) console.log("extraction", state);
        if (values.once && state === "failed") process.exitCode = 1;
        if (!values.once && !stopping) await pause(state === "idle" ? 1500 : 80);
      } catch (error) {
        // Log only error classes, never connection strings, source data or authentication headers.
        console.error("Worker dispatch failed", error instanceof Error ? error.name : "unknown");
        if (values.once) {
          process.exitCode = 1;
          break;
        }
        await pause(Math.min(30000, 1000 * 2 ** Math.min(++failures, 5)));
      }
    } while (!values.once && !stopping);
  } finally {
    await closeDb();
  }
}
