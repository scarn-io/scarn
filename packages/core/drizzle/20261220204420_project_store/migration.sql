CREATE TABLE "app"."project_store_entries" (
	"id" uuid PRIMARY KEY,
	"project_id" uuid NOT NULL,
	"namespace" text NOT NULL,
	"key" text NOT NULL,
	"value_json" jsonb NOT NULL,
	"version" integer NOT NULL,
	"size_bytes" integer NOT NULL,
	"expires_at" timestamp with time zone,
	"updated_by_user_id" uuid,
	"updated_by_task_run_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "app"."task_runs" ADD COLUMN "store_call_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "project_store_entries_project_namespace_key_unique" ON "app"."project_store_entries" ("project_id","namespace","key");--> statement-breakpoint
CREATE INDEX "project_store_entries_expires_at_idx" ON "app"."project_store_entries" ("expires_at") WHERE "expires_at" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."project_store_entries" ADD CONSTRAINT "project_store_entries_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."project_store_entries" ADD CONSTRAINT "project_store_entries_updated_by_task_run_id_task_runs_id_fkey" FOREIGN KEY ("updated_by_task_run_id") REFERENCES "app"."task_runs"("id") ON DELETE SET NULL;