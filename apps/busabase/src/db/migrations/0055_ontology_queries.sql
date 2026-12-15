CREATE TABLE "ont_metric_tests" (
	"id" text PRIMARY KEY NOT NULL,
	"space_id" text NOT NULL,
	"model_id" text NOT NULL,
	"actor" text NOT NULL,
	"version" integer NOT NULL,
	"metric" text NOT NULL,
	"trace_id" text NOT NULL,
	"digest" text NOT NULL,
	"passed" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ont_query_runs" (
	"id" text PRIMARY KEY NOT NULL,
	"space_id" text NOT NULL,
	"model_id" text NOT NULL,
	"actor" text NOT NULL,
	"version" integer NOT NULL,
	"policy_hash" text NOT NULL,
	"plan_hash" text NOT NULL,
	"plan" jsonb NOT NULL,
	"status" text NOT NULL,
	"source_watermark" text NOT NULL,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ont_metric_tests" ADD CONSTRAINT "ont_metric_tests_trace_id_ont_query_runs_id_fk" FOREIGN KEY ("trace_id") REFERENCES "public"."ont_query_runs"("id") ON DELETE no action ON UPDATE no action;