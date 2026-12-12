-- ADR 0028: machines (CLI installs) and the projects they work on.

CREATE TYPE "version_status" AS ENUM('draft', 'active');--> statement-breakpoint
CREATE TABLE "app"."builder_draft_steps" (
	"builder_draft_id" uuid,
	"step_key" text,
	"step_definition_id" uuid NOT NULL,
	"base" integer,
	CONSTRAINT "builder_draft_steps_pkey" PRIMARY KEY("builder_draft_id","step_key")
);
--> statement-breakpoint
CREATE TABLE "app"."builder_drafts" (
	"id" uuid PRIMARY KEY,
	"builder_session_id" uuid NOT NULL,
	"number" integer NOT NULL,
	"saved_by_task_run_id" uuid,
	"pipeline_graph_version_id" uuid,
	"pipeline_base" integer,
	"automation_version_id" uuid,
	"automation_base" integer,
	"saved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "builder_drafts_number_check" CHECK ("number" >= 1)
);
--> statement-breakpoint
CREATE TABLE "app"."machine_projects" (
	"user_id" uuid,
	"machine_id" text,
	"project_id" uuid,
	"last_polled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "machine_projects_pkey" PRIMARY KEY("user_id","machine_id","project_id")
);
--> statement-breakpoint
CREATE TABLE "app"."machines" (
	"user_id" uuid,
	"machine_id" text,
	"name" text NOT NULL,
	"cli_version" text,
	"providers_json" jsonb NOT NULL,
	"schema_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "machines_pkey" PRIMARY KEY("user_id","machine_id"),
	CONSTRAINT "machines_schema_version_check" CHECK ("schema_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD COLUMN "status" "version_status" DEFAULT 'active'::"version_status" NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD COLUMN "builder_session_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD COLUMN "base_version" integer;--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD COLUMN "saved_by_task_run_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."automations" ADD COLUMN "enabled_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD COLUMN "status" "version_status" DEFAULT 'active'::"version_status" NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD COLUMN "builder_session_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD COLUMN "base_version" integer;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD COLUMN "saved_by_task_run_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "builder_session_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "base_version" integer;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "saved_by_task_run_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."task_runs" ADD COLUMN "claimed_by_machine_id" text;--> statement-breakpoint
CREATE INDEX "automation_versions_builder_session_id_idx" ON "app"."automation_versions" ("builder_session_id");--> statement-breakpoint
CREATE INDEX "automation_versions_saved_by_task_run_id_idx" ON "app"."automation_versions" ("saved_by_task_run_id");--> statement-breakpoint
CREATE INDEX "builder_draft_steps_step_definition_id_idx" ON "app"."builder_draft_steps" ("step_definition_id");--> statement-breakpoint
CREATE UNIQUE INDEX "builder_drafts_session_number_unique" ON "app"."builder_drafts" ("builder_session_id","number");--> statement-breakpoint
CREATE INDEX "builder_drafts_saved_by_task_run_id_idx" ON "app"."builder_drafts" ("saved_by_task_run_id");--> statement-breakpoint
CREATE INDEX "builder_drafts_pipeline_graph_version_id_idx" ON "app"."builder_drafts" ("pipeline_graph_version_id");--> statement-breakpoint
CREATE INDEX "builder_drafts_automation_version_id_idx" ON "app"."builder_drafts" ("automation_version_id");--> statement-breakpoint
CREATE INDEX "machine_projects_project_id_idx" ON "app"."machine_projects" ("project_id");--> statement-breakpoint
CREATE INDEX "pipeline_graph_versions_builder_session_id_idx" ON "app"."pipeline_graph_versions" ("builder_session_id");--> statement-breakpoint
CREATE INDEX "pipeline_graph_versions_saved_by_task_run_id_idx" ON "app"."pipeline_graph_versions" ("saved_by_task_run_id");--> statement-breakpoint
CREATE INDEX "step_definitions_builder_session_id_idx" ON "app"."step_definitions" ("builder_session_id");--> statement-breakpoint
CREATE INDEX "step_definitions_saved_by_task_run_id_idx" ON "app"."step_definitions" ("saved_by_task_run_id");--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD CONSTRAINT "automation_versions_builder_session_id_conversations_id_fkey" FOREIGN KEY ("builder_session_id") REFERENCES "app"."conversations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD CONSTRAINT "automation_versions_saved_by_task_run_id_task_runs_id_fkey" FOREIGN KEY ("saved_by_task_run_id") REFERENCES "app"."task_runs"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."builder_draft_steps" ADD CONSTRAINT "builder_draft_steps_builder_draft_id_builder_drafts_id_fkey" FOREIGN KEY ("builder_draft_id") REFERENCES "app"."builder_drafts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."builder_draft_steps" ADD CONSTRAINT "builder_draft_steps_step_definition_id_step_definitions_id_fkey" FOREIGN KEY ("step_definition_id") REFERENCES "app"."step_definitions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."builder_drafts" ADD CONSTRAINT "builder_drafts_builder_session_id_conversations_id_fkey" FOREIGN KEY ("builder_session_id") REFERENCES "app"."conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."builder_drafts" ADD CONSTRAINT "builder_drafts_saved_by_task_run_id_task_runs_id_fkey" FOREIGN KEY ("saved_by_task_run_id") REFERENCES "app"."task_runs"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."builder_drafts" ADD CONSTRAINT "builder_drafts_9A6LBFNV2XTj_fkey" FOREIGN KEY ("pipeline_graph_version_id") REFERENCES "app"."pipeline_graph_versions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."builder_drafts" ADD CONSTRAINT "builder_drafts_EG8gHAc8s2A5_fkey" FOREIGN KEY ("automation_version_id") REFERENCES "app"."automation_versions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."machine_projects" ADD CONSTRAINT "machine_projects_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."machine_projects" ADD CONSTRAINT "machine_projects_machine_fk" FOREIGN KEY ("user_id","machine_id") REFERENCES "app"."machines"("user_id","machine_id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD CONSTRAINT "pipeline_graph_versions_ewChbNAABSVB_fkey" FOREIGN KEY ("builder_session_id") REFERENCES "app"."conversations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD CONSTRAINT "pipeline_graph_versions_saved_by_task_run_id_task_runs_id_fkey" FOREIGN KEY ("saved_by_task_run_id") REFERENCES "app"."task_runs"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD CONSTRAINT "step_definitions_builder_session_id_conversations_id_fkey" FOREIGN KEY ("builder_session_id") REFERENCES "app"."conversations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD CONSTRAINT "step_definitions_saved_by_task_run_id_task_runs_id_fkey" FOREIGN KEY ("saved_by_task_run_id") REFERENCES "app"."task_runs"("id") ON DELETE SET NULL;