CREATE TYPE "setup_definition_kind" AS ENUM('step', 'pipeline', 'automation');--> statement-breakpoint
CREATE TYPE "setup_kind" AS ENUM('library', 'custom');--> statement-breakpoint
CREATE TYPE "setup_state" AS ENUM('active', 'graduating', 'graduated');--> statement-breakpoint
CREATE TABLE "app"."builder_library_picks" (
	"id" uuid PRIMARY KEY,
	"builder_session_id" uuid NOT NULL,
	"builder_draft_id" uuid NOT NULL,
	"entry_ref" text NOT NULL,
	"resolved_version" text NOT NULL,
	"options_json" jsonb NOT NULL,
	"schema_version" integer NOT NULL,
	"base_key" text NOT NULL,
	"build_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "builder_library_picks_schema_version_check" CHECK ("schema_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "app"."setup_keys" (
	"setup_id" uuid,
	"project_id" uuid NOT NULL,
	"definition_kind" "setup_definition_kind",
	"key" text,
	"owned_since" timestamp with time zone DEFAULT now() NOT NULL,
	"owned_until" timestamp with time zone,
	CONSTRAINT "setup_keys_pkey" PRIMARY KEY("setup_id","definition_kind","key")
);
--> statement-breakpoint
CREATE TABLE "app"."setups" (
	"id" uuid PRIMARY KEY,
	"project_id" uuid NOT NULL,
	"kind" "setup_kind" NOT NULL,
	"key" text NOT NULL,
	"entry_ref" text,
	"version_spec" text,
	"resolved_version" text,
	"options_json" jsonb,
	"schema_version" integer NOT NULL,
	"conversation_id" uuid,
	"state" "setup_state" DEFAULT 'active'::"setup_state" NOT NULL,
	"created_by_user_id" uuid,
	"archived_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "setups_schema_version_check" CHECK ("schema_version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD COLUMN "origin" text DEFAULT 'push' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD COLUMN "git_commit" text;--> statement-breakpoint
ALTER TABLE "app"."automation_versions" ADD COLUMN "git_branch" text;--> statement-breakpoint
ALTER TABLE "app"."automations" ADD COLUMN "setup_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD COLUMN "origin" text DEFAULT 'push' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD COLUMN "git_commit" text;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graph_versions" ADD COLUMN "git_branch" text;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graphs" ADD COLUMN "setup_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "origin" text DEFAULT 'push' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "created_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "git_commit" text;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "git_branch" text;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "setup_id" uuid;--> statement-breakpoint
CREATE INDEX "automations_setup_id_idx" ON "app"."automations" ("setup_id");--> statement-breakpoint
CREATE INDEX "builder_library_picks_session_build_hash_idx" ON "app"."builder_library_picks" ("builder_session_id","build_hash");--> statement-breakpoint
CREATE INDEX "builder_library_picks_builder_draft_id_idx" ON "app"."builder_library_picks" ("builder_draft_id");--> statement-breakpoint
CREATE INDEX "pipeline_graphs_setup_id_idx" ON "app"."pipeline_graphs" ("setup_id");--> statement-breakpoint
CREATE INDEX "setup_keys_project_kind_key_owned_idx" ON "app"."setup_keys" ("project_id","definition_kind","key") WHERE "owned_until" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "setups_project_key_live_unique" ON "app"."setups" ("project_id","key") WHERE "archived_at" IS NULL;--> statement-breakpoint
CREATE INDEX "setups_project_id_idx" ON "app"."setups" ("project_id");--> statement-breakpoint
CREATE INDEX "setups_conversation_id_idx" ON "app"."setups" ("conversation_id");--> statement-breakpoint
CREATE INDEX "step_definitions_setup_id_idx" ON "app"."step_definitions" ("setup_id");--> statement-breakpoint
ALTER TABLE "app"."automations" ADD CONSTRAINT "automations_setup_id_setups_id_fkey" FOREIGN KEY ("setup_id") REFERENCES "app"."setups"("id");--> statement-breakpoint
ALTER TABLE "app"."builder_library_picks" ADD CONSTRAINT "builder_library_picks_builder_session_id_conversations_id_fkey" FOREIGN KEY ("builder_session_id") REFERENCES "app"."conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."builder_library_picks" ADD CONSTRAINT "builder_library_picks_builder_draft_id_builder_drafts_id_fkey" FOREIGN KEY ("builder_draft_id") REFERENCES "app"."builder_drafts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."pipeline_graphs" ADD CONSTRAINT "pipeline_graphs_setup_id_setups_id_fkey" FOREIGN KEY ("setup_id") REFERENCES "app"."setups"("id");--> statement-breakpoint
ALTER TABLE "app"."setup_keys" ADD CONSTRAINT "setup_keys_setup_id_setups_id_fkey" FOREIGN KEY ("setup_id") REFERENCES "app"."setups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."setup_keys" ADD CONSTRAINT "setup_keys_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."setups" ADD CONSTRAINT "setups_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."setups" ADD CONSTRAINT "setups_conversation_id_conversations_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "app"."conversations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD CONSTRAINT "step_definitions_setup_id_setups_id_fkey" FOREIGN KEY ("setup_id") REFERENCES "app"."setups"("id");--> statement-breakpoint
UPDATE "app"."automation_versions" SET "origin" = 'builder' WHERE "builder_session_id" IS NOT NULL;--> statement-breakpoint
UPDATE "app"."pipeline_graph_versions" SET "origin" = 'builder' WHERE "builder_session_id" IS NOT NULL;--> statement-breakpoint
UPDATE "app"."step_definitions" SET "origin" = 'builder' WHERE "builder_session_id" IS NOT NULL;