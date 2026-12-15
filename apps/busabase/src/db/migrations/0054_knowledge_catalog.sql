ALTER TYPE "public"."busabase_operation_kind" ADD VALUE 'ontology_assertion_decide' BEFORE 'html_document_update';--> statement-breakpoint
CREATE TABLE "ont_assertion_sources" (
	"assertion_id" text NOT NULL,
	"candidate_id" text PRIMARY KEY NOT NULL,
	"cr_id" text NOT NULL,
	CONSTRAINT "ont_assertion_sources_cr_id_unique" UNIQUE("cr_id")
);
--> statement-breakpoint
CREATE TABLE "ont_assertions" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"space_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer NOT NULL,
	"predicate" text NOT NULL,
	"subject" text NOT NULL,
	"object" text NOT NULL,
	"polarity" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ont_candidates" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"space_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer NOT NULL,
	"source_id" text NOT NULL,
	"job_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"evidence" jsonb NOT NULL,
	"claim" jsonb NOT NULL,
	"cr_id" text
);
--> statement-breakpoint
CREATE TABLE "ont_catalogs" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"space_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text NOT NULL,
	"baseline" jsonb NOT NULL,
	"locks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ignored" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ont_decisions" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"space_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"candidate_id" text NOT NULL,
	"actor" text NOT NULL,
	"verdict" text NOT NULL,
	"reason" text NOT NULL,
	"cr_id" text
);
--> statement-breakpoint
CREATE TABLE "ont_import_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"space_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"source" text NOT NULL,
	"revision" integer NOT NULL,
	"artifact_hash" text NOT NULL,
	"status" text DEFAULT 'preview' NOT NULL,
	"report" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ont_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"space_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer NOT NULL,
	"actor" text NOT NULL,
	"kind" text NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"fingerprint" text NOT NULL,
	"input" jsonb NOT NULL,
	"checkpoint" integer DEFAULT 0 NOT NULL,
	"attempt" integer DEFAULT 0 NOT NULL,
	"lease" text,
	"lease_until" timestamp with time zone,
	"outcome" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ont_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"space_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"config" jsonb NOT NULL,
	"disabled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ont_assertion_sources" ADD CONSTRAINT "ont_assertion_sources_assertion_id_ont_assertions_id_fk" FOREIGN KEY ("assertion_id") REFERENCES "public"."ont_assertions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_assertion_sources" ADD CONSTRAINT "ont_assertion_sources_candidate_id_ont_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."ont_candidates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_assertion_sources" ADD CONSTRAINT "ont_assertion_sources_cr_id_busabase_change_requests_id_fk" FOREIGN KEY ("cr_id") REFERENCES "public"."busabase_change_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_assertions" ADD CONSTRAINT "ont_assertions_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_candidates" ADD CONSTRAINT "ont_candidates_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_candidates" ADD CONSTRAINT "ont_candidates_source_id_ont_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."ont_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_candidates" ADD CONSTRAINT "ont_candidates_job_id_ont_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."ont_jobs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_candidates" ADD CONSTRAINT "ont_candidates_cr_id_busabase_change_requests_id_fk" FOREIGN KEY ("cr_id") REFERENCES "public"."busabase_change_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_catalogs" ADD CONSTRAINT "ont_catalogs_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_decisions" ADD CONSTRAINT "ont_decisions_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_decisions" ADD CONSTRAINT "ont_decisions_candidate_id_ont_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."ont_candidates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_decisions" ADD CONSTRAINT "ont_decisions_cr_id_busabase_change_requests_id_fk" FOREIGN KEY ("cr_id") REFERENCES "public"."busabase_change_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_import_runs" ADD CONSTRAINT "ont_import_runs_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_jobs" ADD CONSTRAINT "ont_jobs_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_sources" ADD CONSTRAINT "ont_sources_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ont_claim_key" ON "ont_assertions" USING btree ("space_id","model_id","version","predicate","subject","object","polarity");--> statement-breakpoint
CREATE UNIQUE INDEX "ont_candidate_origin" ON "ont_candidates" USING btree ("space_id","model_id","fingerprint");--> statement-breakpoint
CREATE UNIQUE INDEX "ont_catalog_source" ON "ont_catalogs" USING btree ("space_id","model_id","source");--> statement-breakpoint
CREATE UNIQUE INDEX "ont_job_request" ON "ont_jobs" USING btree ("space_id","model_id","fingerprint");