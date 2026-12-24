ALTER TABLE "app"."task_runs" ADD COLUMN "runtime_ready_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."task_runs" ADD COLUMN "runtime_start_ms" integer;--> statement-breakpoint
CREATE INDEX "task_runs_project_created_at_idx" ON "app"."task_runs" ("project_id","created_at","environment_version_id");