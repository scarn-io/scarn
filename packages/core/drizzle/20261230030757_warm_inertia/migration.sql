CREATE TYPE "pipeline_run_attempt_kind" AS ENUM('start', 'rerun', 'steer', 'overrule', 'rerun_failed');--> statement-breakpoint
CREATE TABLE "app"."pipeline_run_attempts" (
	"pipeline_run_id" uuid,
	"number" integer,
	"kind" "pipeline_run_attempt_kind" NOT NULL,
	"from_visit_id" uuid,
	"started_by_user_id" uuid,
	"started_at" timestamp with time zone NOT NULL,
	"status" "pipeline_run_status",
	"end_node_id" text,
	"cancelled_by_user_id" uuid,
	"completed_at" timestamp with time zone,
	"error_json" jsonb,
	"output_json" jsonb,
	"lanes_json" jsonb,
	"schema_version" integer NOT NULL,
	CONSTRAINT "pipeline_run_attempts_pkey" PRIMARY KEY("pipeline_run_id","number"),
	CONSTRAINT "pipeline_run_attempts_schema_version_check" CHECK ("schema_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."node_visits" ADD COLUMN "attempt_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."node_visits" ADD COLUMN "superseded_in_attempt" integer;--> statement-breakpoint
ALTER TABLE "app"."node_visits" ADD COLUMN "status_before_superseded" "node_visit_status";--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "attempt_number" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_run_attempts" ADD CONSTRAINT "pipeline_run_attempts_pipeline_run_id_pipeline_runs_id_fkey" FOREIGN KEY ("pipeline_run_id") REFERENCES "app"."pipeline_runs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."pipeline_run_attempts" ADD CONSTRAINT "pipeline_run_attempts_from_visit_id_node_visits_id_fkey" FOREIGN KEY ("from_visit_id") REFERENCES "app"."node_visits"("id") ON DELETE SET NULL;