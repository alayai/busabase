ALTER TYPE "public"."busabase_operation_kind" ADD VALUE 'ontology_publish' BEFORE 'html_document_update';--> statement-breakpoint
CREATE TABLE "ont_assets" (
	"id" text PRIMARY KEY NOT NULL,
	"model_id" text NOT NULL,
	"space_id" text NOT NULL,
	"object_key" text NOT NULL,
	"name" text NOT NULL,
	"size" integer NOT NULL,
	"sha256" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ont_assets_object_key_unique" UNIQUE("object_key")
);
--> statement-breakpoint
CREATE TABLE "ont_models" (
	"id" text PRIMARY KEY NOT NULL,
	"space_id" text NOT NULL,
	"namespace" text NOT NULL,
	"draft" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"active" integer DEFAULT 0 NOT NULL,
	"restored_from" integer,
	"pending" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ont_versions" (
	"model_id" text NOT NULL,
	"space_id" text NOT NULL,
	"version" integer NOT NULL,
	"cr_id" text NOT NULL,
	"body" jsonb NOT NULL,
	"digest" text NOT NULL,
	"restored_from" integer,
	"reviewer" text NOT NULL,
	"message" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ont_versions_model_id_version_pk" PRIMARY KEY("model_id","version"),
	CONSTRAINT "ont_versions_cr_id_unique" UNIQUE("cr_id")
);
--> statement-breakpoint
ALTER TABLE "ont_assets" ADD CONSTRAINT "ont_assets_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_models" ADD CONSTRAINT "ont_models_id_busabase_nodes_id_fk" FOREIGN KEY ("id") REFERENCES "public"."busabase_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_models" ADD CONSTRAINT "ont_models_pending_busabase_change_requests_id_fk" FOREIGN KEY ("pending") REFERENCES "public"."busabase_change_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_versions" ADD CONSTRAINT "ont_versions_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_versions" ADD CONSTRAINT "ont_versions_cr_id_busabase_change_requests_id_fk" FOREIGN KEY ("cr_id") REFERENCES "public"."busabase_change_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ont_models_space_namespace" ON "ont_models" USING btree ("space_id","namespace");