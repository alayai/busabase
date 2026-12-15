CREATE TABLE "ont_audit" (
	"id" text PRIMARY KEY NOT NULL,
	"space_id" text NOT NULL,
	"subject" text NOT NULL,
	"action" text NOT NULL,
	"resource" text NOT NULL,
	"decision" text NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ont_members" (
	"space_id" text NOT NULL,
	"subject" text NOT NULL,
	"roles" jsonb NOT NULL,
	"models" jsonb NOT NULL,
	"sources" jsonb NOT NULL,
	"denied" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"updated" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ont_members_space_id_subject_pk" PRIMARY KEY("space_id","subject")
);
--> statement-breakpoint
CREATE TABLE "ont_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"space_id" text NOT NULL,
	"subject" text NOT NULL,
	"revision" integer NOT NULL,
	"expires" timestamp with time zone NOT NULL
);
