import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { busabaseChangeRequests, busabaseNodes } from "../../db/schema";
import type { Model } from "./model";

const stamp = () => timestamp("created_at", { withTimezone: true }).defaultNow().notNull();
// Derived per-model data. The empty record ID carries the validated schema and head digest.
export const ontValidationIndex=pgTable("ont_validation_index",{
  space:text("space_id").notNull(),
  model:text("model_id").notNull(),
  row:text("record_id").notNull(),
  base:text("base_id").notNull(),
  head:text("head_id").notNull(),
  keys:text("keys").array().notNull(),
  targets:text("targets").array().notNull(),
},t=>[
  primaryKey({columns:[t.space,t.model,t.row]}),
  index("ont_validation_keys_idx").using("gin",t.keys),
  index("ont_validation_targets_idx").using("gin",t.targets),
]);
export const ontMembers = pgTable(
  "ont_members",
  {
    space: text("space_id").notNull(),
    subject: text("subject").notNull(),
    roles: jsonb("roles").$type<string[]>().notNull(),
    models: jsonb("models").$type<string[]>().notNull(),
    sources: jsonb("sources").$type<string[]>().notNull(),
    denied: jsonb("denied").$type<string[]>().notNull(),
    revision: integer("revision").notNull().default(1),
    updated: timestamp("updated", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.space, t.subject] })],
);
export const ontSessions = pgTable("ont_sessions", {
  id: text("id").primaryKey(),
  space: text("space_id").notNull(),
  subject: text("subject").notNull(),
  revision: integer("revision").notNull(),
  expires: timestamp("expires", { withTimezone: true }).notNull(),
});
export const ontAudit = pgTable("ont_audit", {
  id: text("id").primaryKey(),
  space: text("space_id").notNull(),
  subject: text("subject").notNull(),
  action: text("action").notNull(),
  resource: text("resource").notNull(),
  decision: text("decision").notNull(),
  detail: jsonb("detail").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: stamp(),
});
// No raw questions, evidence text or query results in the trace.
export const ontQueryRuns = pgTable("ont_query_runs", {
  id: text("id").primaryKey(),
  space: text("space_id").notNull(),
  modelId: text("model_id").notNull(),
  actor: text("actor").notNull(),
  version: integer("version").notNull(),
  policy: text("policy_hash").notNull(),
  planHash: text("plan_hash").notNull(),
  plan: jsonb("plan").$type<Record<string, unknown>>().notNull(),
  state: text("status").notNull(),
  watermark: text("source_watermark").notNull(),
  stats: jsonb("stats").$type<Record<string, unknown>>().notNull().default({}),
  expires: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: stamp(),
});
export const ontMetricTests = pgTable("ont_metric_tests", {
  id: text("id").primaryKey(),
  space: text("space_id").notNull(),
  modelId: text("model_id").notNull(),
  actor: text("actor").notNull(),
  version: integer("version").notNull(),
  metric: text("metric").notNull(),
  trace: text("trace_id")
    .notNull()
    .references(() => ontQueryRuns.id),
  digest: text("digest").notNull(),
  passed: integer("passed").notNull(),
  createdAt: stamp(),
});
export const ontModels = pgTable(
  "ont_models",
  {
    id: text("id")
      .primaryKey()
      .references(() => busabaseNodes.id, { onDelete: "cascade" }),
    space: text("space_id").notNull(),
    namespace: text("namespace").notNull(),
    draft: jsonb("draft").$type<Model>().notNull(),
    revision: integer("revision").notNull().default(1),
    active: integer("active").default(0).notNull(),
    restoredFrom: integer("restored_from"),
    pending: text("pending").references(() => busabaseChangeRequests.id),
    createdAt: stamp(),
  },
  (t) => [uniqueIndex("ont_models_space_namespace").on(t.space, t.namespace)],
);
export const ontVersions = pgTable(
  "ont_versions",
  {
    modelId: text("model_id")
      .notNull()
      .references(() => ontModels.id),
    space: text("space_id").notNull(),
    version: integer("version").notNull(),
    cr: text("cr_id")
      .notNull()
      .unique()
      .references(() => busabaseChangeRequests.id),
    body: jsonb("body").$type<Model>().notNull(),
    digest: text("digest").notNull(),
    restoredFrom: integer("restored_from"),
    reviewer: text("reviewer").notNull(),
    message: text("message").notNull(),
    createdAt: stamp(),
  },
  (t) => [primaryKey({ columns: [t.modelId, t.version] })],
);
// Validation receipts and the durable event stream share the publication transaction.
export const ontChecks = pgTable("ont_checks", {
  id: text("id").primaryKey(),
  space: text("space_id").notNull(),
  modelId: text("model_id")
    .notNull()
    .references(() => ontModels.id),
  revision: integer("revision").notNull(),
  kind: text("kind").notNull(),
  digest: text("digest").notNull(),
  sourceDigest: text("source_digest").notNull(),
  counts: jsonb("counts").$type<Record<string, number>>().notNull(),
  issues: jsonb("issues").$type<{ code: string; at: string; message: string }[]>().notNull(),
  createdAt: stamp(),
});
export const ontEvents = pgTable("ont_outbox", {
  cr: text("cr_id")
    .primaryKey()
    .references(() => busabaseChangeRequests.id),
  space: text("space_id").notNull(),
  modelId: text("model_id")
    .notNull()
    .references(() => ontModels.id),
  version: integer("version").notNull(),
  receipt: text("receipt_id")
    .notNull()
    .references(() => ontChecks.id),
  event: text("event").notNull(),
  createdAt: stamp(),
});
export const ontAssets = pgTable("ont_assets", {
  id: text("id").primaryKey(),
  modelId: text("model_id")
    .notNull()
    .references(() => ontModels.id),
  space: text("space_id").notNull(),
  key: text("object_key").notNull().unique(),
  name: text("name").notNull(),
  size: integer("size").notNull(),
  sha: text("sha256").notNull(),
  state: text("state").notNull().default("pending"),
  createdAt: stamp(),
});

const scoped = () => ({
  id: text("id").primaryKey(),
  modelId: text("model_id")
    .notNull()
    .references(() => ontModels.id),
  space: text("space_id").notNull(),
  createdAt: stamp(),
});
export const ontJobs = pgTable(
  "ont_jobs",
  {
    ...scoped(),
    version: integer("version").notNull(),
    actor: text("actor").notNull(),
    kind: text("kind").notNull(),
    state: text("state").notNull().default("queued"),
    fingerprint: text("fingerprint").notNull(),
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    checkpoint: integer("checkpoint").notNull().default(0),
    attempt: integer("attempt").notNull().default(0),
    lease: text("lease"),
    until: timestamp("lease_until", { withTimezone: true }),
    outcome: jsonb("outcome").$type<Record<string, unknown>>().notNull().default({}),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("ont_job_request").on(t.space, t.modelId, t.fingerprint)],
);
export const ontSources = pgTable("ont_sources", {
  ...scoped(),
  kind: text("kind").notNull(),
  name: text("name").notNull(),
  config: jsonb("config").$type<Record<string, unknown>>().notNull(),
  disabled: timestamp("disabled_at", { withTimezone: true }),
});
export const ontCandidates = pgTable(
  "ont_candidates",
  {
    ...scoped(),
    version: integer("version").notNull(),
    sourceId: text("source_id")
      .notNull()
      .references(() => ontSources.id),
    jobId: text("job_id")
      .notNull()
      .references(() => ontJobs.id),
    fingerprint: text("fingerprint").notNull(),
    status: text("status").notNull().default("pending"),
    evidence: jsonb("evidence").$type<import("./knowledge").Evidence>().notNull(),
    claim: jsonb("claim").$type<import("./knowledge").Claim>().notNull(),
    cr: text("cr_id").references(() => busabaseChangeRequests.id),
  },
  (t) => [uniqueIndex("ont_candidate_origin").on(t.space, t.modelId, t.fingerprint)],
);
export const ontDecisions = pgTable("ont_decisions", {
  ...scoped(),
  candidate: text("candidate_id")
    .notNull()
    .references(() => ontCandidates.id),
  actor: text("actor").notNull(),
  verdict: text("verdict").notNull(),
  reason: text("reason").notNull(),
  cr: text("cr_id").references(() => busabaseChangeRequests.id),
});
export const ontAssertions = pgTable(
  "ont_assertions",
  {
    ...scoped(),
    version: integer("version").notNull(),
    predicate: text("predicate").notNull(),
    subject: text("subject").notNull(),
    object: text("object").notNull(),
    polarity: text("polarity").notNull(),
  },
  (t) => [
    uniqueIndex("ont_claim_key").on(
      t.space,
      t.modelId,
      t.version,
      t.predicate,
      t.subject,
      t.object,
      t.polarity,
    ),
  ],
);
export const ontAssertionSources = pgTable("ont_assertion_sources", {
  assertion: text("assertion_id")
    .notNull()
    .references(() => ontAssertions.id),
  candidate: text("candidate_id")
    .primaryKey()
    .references(() => ontCandidates.id),
  cr: text("cr_id")
    .notNull()
    .unique()
    .references(() => busabaseChangeRequests.id),
});
export const ontImports = pgTable("ont_import_runs", {
  ...scoped(),
  source: text("source").notNull(),
  revision: integer("revision").notNull(),
  hash: text("artifact_hash").notNull(),
  status: text("status").notNull().default("preview"),
  report: jsonb("report").$type<import("./discovery").Proposal>().notNull(),
});
export const ontCatalogs = pgTable(
  "ont_catalogs",
  {
    ...scoped(),
    source: text("source").notNull(),
    baseline: jsonb("baseline").$type<Model>().notNull(),
    locks: jsonb("locks").$type<string[]>().notNull().default([]),
    ignored: jsonb("ignored").$type<string[]>().notNull().default([]),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex("ont_catalog_source").on(t.space, t.modelId, t.source)],
);
