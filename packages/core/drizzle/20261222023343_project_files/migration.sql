CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TABLE "app"."project_file_contents" (
	"file_id" uuid PRIMARY KEY,
	"project_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"content" text NOT NULL,
	"search" tsvector GENERATED ALWAYS AS (to_tsvector('simple'::regconfig, content)) STORED NOT NULL,
	"indexed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."project_file_uploads" (
	"id" uuid PRIMARY KEY,
	"project_id" uuid NOT NULL,
	"file_id" uuid,
	"path" text NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text,
	"size_bytes" bigint DEFAULT 0 NOT NULL,
	"if_revision" integer,
	"created_by_user_id" uuid,
	"created_by_task_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."project_files" (
	"id" uuid PRIMARY KEY,
	"project_id" uuid NOT NULL,
	"path" text NOT NULL,
	"revision" integer NOT NULL,
	"object_key" text NOT NULL,
	"size_bytes" bigint NOT NULL,
	"content_type" text NOT NULL,
	"kind" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_user_id" uuid,
	"updated_by_task_run_id" uuid
);
--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "save_outputs_json" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."task_runs" ADD COLUMN "files_call_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "project_file_contents_project_id_idx" ON "app"."project_file_contents" ("project_id");--> statement-breakpoint
CREATE INDEX "project_file_contents_search_idx" ON "app"."project_file_contents" USING gin ("search");--> statement-breakpoint
CREATE INDEX "project_file_uploads_project_id_idx" ON "app"."project_file_uploads" ("project_id");--> statement-breakpoint
CREATE INDEX "project_file_uploads_expires_at_idx" ON "app"."project_file_uploads" ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "project_files_project_path_unique" ON "app"."project_files" ("project_id","path");--> statement-breakpoint
CREATE INDEX "project_files_project_path_prefix_idx" ON "app"."project_files" ("project_id","path" text_pattern_ops);--> statement-breakpoint
CREATE INDEX "project_files_path_trgm_idx" ON "app"."project_files" USING gin ("path" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "project_files_updated_by_task_run_id_idx" ON "app"."project_files" ("updated_by_task_run_id");--> statement-breakpoint
CREATE INDEX "project_store_entries_updated_by_task_run_id_idx" ON "app"."project_store_entries" ("updated_by_task_run_id");--> statement-breakpoint
CREATE INDEX "task_artifacts_relative_store_path_trgm_idx" ON "app"."task_artifacts" USING gin ("relative_store_path" gin_trgm_ops);--> statement-breakpoint
ALTER TABLE "app"."project_file_contents" ADD CONSTRAINT "project_file_contents_file_id_project_files_id_fkey" FOREIGN KEY ("file_id") REFERENCES "app"."project_files"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."project_file_contents" ADD CONSTRAINT "project_file_contents_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."project_file_uploads" ADD CONSTRAINT "project_file_uploads_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."project_files" ADD CONSTRAINT "project_files_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."project_files" ADD CONSTRAINT "project_files_updated_by_task_run_id_task_runs_id_fkey" FOREIGN KEY ("updated_by_task_run_id") REFERENCES "app"."task_runs"("id") ON DELETE SET NULL;