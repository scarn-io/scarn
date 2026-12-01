DROP INDEX "app"."pipeline_runs_project_created_at_idx";--> statement-breakpoint
CREATE INDEX "pipeline_runs_project_created_at_id_idx" ON "app"."pipeline_runs" ("project_id","created_at","id");--> statement-breakpoint
CREATE INDEX "task_runs_project_running_created_at_idx" ON "app"."task_runs" ("project_id","created_at","id") WHERE "status" = 'running';