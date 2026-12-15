CREATE TABLE "ont_checks" (
	"id" text PRIMARY KEY NOT NULL,
	"space_id" text NOT NULL,
	"model_id" text NOT NULL,
	"revision" integer NOT NULL,
	"kind" text NOT NULL,
	"digest" text NOT NULL,
	"source_digest" text NOT NULL,
	"counts" jsonb NOT NULL,
	"issues" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ont_outbox" (
	"cr_id" text PRIMARY KEY NOT NULL,
	"space_id" text NOT NULL,
	"model_id" text NOT NULL,
	"version" integer NOT NULL,
	"receipt_id" text NOT NULL,
	"event" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ont_checks" ADD CONSTRAINT "ont_checks_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_outbox" ADD CONSTRAINT "ont_outbox_cr_id_busabase_change_requests_id_fk" FOREIGN KEY ("cr_id") REFERENCES "public"."busabase_change_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_outbox" ADD CONSTRAINT "ont_outbox_model_id_ont_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ont_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ont_outbox" ADD CONSTRAINT "ont_outbox_receipt_id_ont_checks_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."ont_checks"("id") ON DELETE no action ON UPDATE no action;