CREATE TABLE "ont_validation_index" (
	"space_id" text NOT NULL,
	"model_id" text NOT NULL,
	"record_id" text NOT NULL,
	"base_id" text NOT NULL,
	"head_id" text NOT NULL,
	"keys" text[] NOT NULL,
	"targets" text[] NOT NULL,
	CONSTRAINT "ont_validation_index_space_id_model_id_record_id_pk" PRIMARY KEY("space_id","model_id","record_id")
);
--> statement-breakpoint
CREATE INDEX "ont_validation_keys_idx" ON "ont_validation_index" USING gin ("keys");--> statement-breakpoint
CREATE INDEX "ont_validation_targets_idx" ON "ont_validation_index" USING gin ("targets");