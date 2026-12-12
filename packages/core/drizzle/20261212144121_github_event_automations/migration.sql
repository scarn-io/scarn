CREATE TYPE "inbound_event_status" AS ENUM('received', 'processed', 'failed');--> statement-breakpoint
ALTER TYPE "concurrency_group_kind" ADD VALUE 'event_rule' BEFORE 'step';--> statement-breakpoint
CREATE TABLE "app"."automation_event_rules" (
	"id" uuid PRIMARY KEY,
	"automation_id" uuid NOT NULL,
	"key" text NOT NULL,
	"event" text NOT NULL,
	"concurrency_max" integer NOT NULL,
	"concurrency_waiting" integer NOT NULL,
	"concurrency_group_keys" text[] DEFAULT '{}'::text[] NOT NULL,
	"removed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."inbound_event_dispatches" (
	"id" uuid PRIMARY KEY,
	"inbound_event_id" uuid NOT NULL,
	"project_id" uuid,
	"automation_id" uuid,
	"rule_key" text,
	"outcome" text NOT NULL,
	"reason" text,
	"task_id" uuid,
	"pipeline_run_id" uuid,
	"turn_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."standalone_conversation_turns" (
	"id" uuid PRIMARY KEY,
	"project_id" uuid NOT NULL,
	"conversation_id" uuid NOT NULL,
	"step_definition_id" uuid NOT NULL,
	"started_by_automation_id" uuid,
	"started_by_event_rule_id" uuid NOT NULL,
	"concurrency_max" integer NOT NULL,
	"concurrency_waiting" integer NOT NULL,
	"concurrency_group_keys" text[] NOT NULL,
	"input_json" jsonb,
	"state" text NOT NULL,
	"task_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "standalone_conversation_turns_state_check" CHECK ("state" in ('pending', 'started', 'cancelled', 'skipped')),
	CONSTRAINT "standalone_conversation_turns_task_check" CHECK (("state" = 'started') = ("task_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "app"."standalone_turn_concurrency_groups" (
	"turn_id" uuid,
	"concurrency_group_id" uuid,
	"scope" text NOT NULL,
	"holding" boolean NOT NULL,
	CONSTRAINT "standalone_turn_concurrency_groups_pkey" PRIMARY KEY("turn_id","concurrency_group_id")
);
--> statement-breakpoint
ALTER TABLE "app"."slack_inbound_events" RENAME TO "inbound_events";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" DROP CONSTRAINT "slack_inbound_events_task_id_tasks_id_fkey";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" DROP CONSTRAINT "slack_inbound_events_pipeline_run_id_pipeline_runs_id_fkey";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" RENAME COLUMN "event_id" TO "external_id";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" RENAME CONSTRAINT "slack_inbound_events_schema_version_check" TO "inbound_events_schema_version_check";--> statement-breakpoint
ALTER INDEX "app"."slack_inbound_events_received_idx" RENAME TO "inbound_events_received_idx";--> statement-breakpoint
ALTER INDEX "app"."slack_inbound_events_received_at_idx" RENAME TO "inbound_events_received_at_idx";--> statement-breakpoint
DROP INDEX "app"."slack_inbound_events_event_id_unique";--> statement-breakpoint
ALTER TABLE "app"."github_installations" ADD COLUMN "grants_json" jsonb;--> statement-breakpoint
ALTER TABLE "app"."github_installations" ADD COLUMN "schema_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."github_installations" ALTER COLUMN "schema_version" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "app"."inbound_events" ADD COLUMN "source" text DEFAULT 'slack' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "conversation_key" text;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "started_by_event_rule_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD COLUMN "started_by_event_rule_id" uuid;--> statement-breakpoint
UPDATE "app"."inbound_events"
SET payload_json = payload_json || jsonb_build_object(
  'teamId', team_id, 'slackUserId', slack_user_id, 'senderName', sender_name
), schema_version = 2
WHERE schema_version = 1;
--> statement-breakpoint
INSERT INTO "app"."inbound_event_dispatches"
  (id, inbound_event_id, project_id, outcome, reason, task_id, pipeline_run_id, created_at)
SELECT e.id, e.id, coalesce(r.project_id, t.project_id),
  CASE WHEN e.status = 'started' THEN 'started'
       WHEN e.status = 'followed_up' OR e.reason = 'run_held' THEN 'held'
       WHEN e.status IN ('failed', 'rejected') THEN 'failed' ELSE 'skipped' END,
  e.reason, e.task_id, e.pipeline_run_id, coalesce(e.processed_at, e.received_at)
FROM "app"."inbound_events" e
LEFT JOIN "app"."pipeline_runs" r ON r.id = e.pipeline_run_id
LEFT JOIN "app"."tasks" t ON t.id = e.task_id
WHERE e.status <> 'received';
--> statement-breakpoint
INSERT INTO "app"."inbound_event_dispatches"
  (id, inbound_event_id, project_id, automation_id, rule_key, outcome, reason, created_at)
SELECT encode(
  set_bit(set_bit(overlay(uuid_send(gen_random_uuid())
    PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
    FROM 1 FOR 6), 52, 1), 53, 1), 'hex'
)::uuid, e.id, coalesce(r.project_id, t.project_id), a.id,
  matched.rule, 'skipped', 'not_first_match',
  coalesce(e.processed_at, e.received_at) + matched.position * interval '1 millisecond'
FROM "app"."inbound_events" e
CROSS JOIN LATERAL unnest(e.also_matched) WITH ORDINALITY AS matched(rule, position)
LEFT JOIN "app"."pipeline_runs" r ON r.id = e.pipeline_run_id
LEFT JOIN "app"."tasks" t ON t.id = e.task_id
LEFT JOIN "app"."automations" a ON a.project_id = coalesce(r.project_id, t.project_id)
  AND a.key = split_part(matched.rule, '/', 1);
--> statement-breakpoint
ALTER TABLE "app"."inbound_events" DROP COLUMN "team_id";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" DROP COLUMN "slack_user_id";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" DROP COLUMN "task_id";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" DROP COLUMN "sender_name";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" DROP COLUMN "pipeline_run_id";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" DROP COLUMN "also_matched";--> statement-breakpoint
DROP INDEX "app"."inbound_events_received_idx";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "app"."inbound_events" ALTER COLUMN "status" TYPE "inbound_event_status"
  USING (CASE WHEN status::text = 'received' THEN 'received'
              WHEN status::text = 'failed' THEN 'failed' ELSE 'processed' END)::"inbound_event_status";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" ALTER COLUMN "status" SET DEFAULT 'received'::"inbound_event_status";--> statement-breakpoint
CREATE INDEX "inbound_events_received_idx" ON "app"."inbound_events" ("received_at") WHERE status = 'received';--> statement-breakpoint
CREATE UNIQUE INDEX "automation_event_rules_automation_key_live_unique" ON "app"."automation_event_rules" ("automation_id","key") WHERE "removed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "inbound_event_dispatches_event_idx" ON "app"."inbound_event_dispatches" ("inbound_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "inbound_events_source_external_id_unique" ON "app"."inbound_events" ("source","external_id");--> statement-breakpoint
CREATE INDEX "pipeline_runs_started_by_event_rule_id_idx" ON "app"."pipeline_runs" ("started_by_event_rule_id");--> statement-breakpoint
CREATE INDEX "standalone_conversation_turns_pending_idx" ON "app"."standalone_conversation_turns" ("conversation_id","created_at","id") WHERE "state" = 'pending';--> statement-breakpoint
CREATE INDEX "standalone_conversation_turns_event_rule_idx" ON "app"."standalone_conversation_turns" ("started_by_event_rule_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "standalone_conversation_turns_task_unique" ON "app"."standalone_conversation_turns" ("task_id");--> statement-breakpoint
CREATE INDEX "standalone_turn_concurrency_groups_group_scope_idx" ON "app"."standalone_turn_concurrency_groups" ("concurrency_group_id","scope");--> statement-breakpoint
ALTER TABLE "app"."automation_event_rules" ADD CONSTRAINT "automation_event_rules_automation_id_automations_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "app"."automations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."inbound_event_dispatches" ADD CONSTRAINT "inbound_event_dispatches_w608OIXdq5jU_fkey" FOREIGN KEY ("inbound_event_id") REFERENCES "app"."inbound_events"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."inbound_event_dispatches" ADD CONSTRAINT "inbound_event_dispatches_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."inbound_event_dispatches" ADD CONSTRAINT "inbound_event_dispatches_automation_id_automations_id_fkey" FOREIGN KEY ("automation_id") REFERENCES "app"."automations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."inbound_event_dispatches" ADD CONSTRAINT "inbound_event_dispatches_task_id_tasks_id_fkey" FOREIGN KEY ("task_id") REFERENCES "app"."tasks"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."inbound_event_dispatches" ADD CONSTRAINT "inbound_event_dispatches_pipeline_run_id_pipeline_runs_id_fkey" FOREIGN KEY ("pipeline_run_id") REFERENCES "app"."pipeline_runs"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."inbound_event_dispatches" ADD CONSTRAINT "inbound_event_dispatches_1a9mDSCs1DsO_fkey" FOREIGN KEY ("turn_id") REFERENCES "app"."standalone_conversation_turns"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD CONSTRAINT "pipeline_runs_oT7xVaQUf1Iy_fkey" FOREIGN KEY ("started_by_event_rule_id") REFERENCES "app"."automation_event_rules"("id");--> statement-breakpoint
ALTER TABLE "app"."standalone_conversation_turns" ADD CONSTRAINT "standalone_conversation_turns_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."standalone_conversation_turns" ADD CONSTRAINT "standalone_conversation_turns_Fm0LUNJLYY2D_fkey" FOREIGN KEY ("conversation_id") REFERENCES "app"."conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."standalone_conversation_turns" ADD CONSTRAINT "standalone_conversation_turns_ONR0lVB4VSyB_fkey" FOREIGN KEY ("step_definition_id") REFERENCES "app"."step_definitions"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "app"."standalone_conversation_turns" ADD CONSTRAINT "standalone_conversation_turns_DI40y2OXOvHd_fkey" FOREIGN KEY ("started_by_automation_id") REFERENCES "app"."automations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."standalone_conversation_turns" ADD CONSTRAINT "standalone_conversation_turns_0YqCVHeRQyAX_fkey" FOREIGN KEY ("started_by_event_rule_id") REFERENCES "app"."automation_event_rules"("id");--> statement-breakpoint
ALTER TABLE "app"."standalone_conversation_turns" ADD CONSTRAINT "standalone_conversation_turns_task_id_tasks_id_fkey" FOREIGN KEY ("task_id") REFERENCES "app"."tasks"("id");--> statement-breakpoint
ALTER TABLE "app"."standalone_turn_concurrency_groups" ADD CONSTRAINT "standalone_turn_concurrency_groups_DeeS96qymSXf_fkey" FOREIGN KEY ("turn_id") REFERENCES "app"."standalone_conversation_turns"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."standalone_turn_concurrency_groups" ADD CONSTRAINT "standalone_turn_concurrency_groups_g5jVIfLJ7BLJ_fkey" FOREIGN KEY ("concurrency_group_id") REFERENCES "app"."concurrency_groups"("id");--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD CONSTRAINT "tasks_started_by_event_rule_id_automation_event_rules_id_fkey" FOREIGN KEY ("started_by_event_rule_id") REFERENCES "app"."automation_event_rules"("id");--> statement-breakpoint
ALTER TABLE "app"."github_installations" ADD CONSTRAINT "github_installations_schema_version_check" CHECK ("schema_version" >= 1);--> statement-breakpoint
ALTER TABLE "app"."tasks" DROP CONSTRAINT "tasks_owner_check", ADD CONSTRAINT "tasks_owner_check" CHECK ("work_item_id" IS NOT NULL OR "conversation_id" IS NOT NULL OR "started_by_schedule_id" IS NOT NULL OR "started_by_event_rule_id" IS NOT NULL OR "started_by_integration_id" IS NOT NULL OR "pipeline_run_id" IS NOT NULL);--> statement-breakpoint
DROP TYPE "slack_inbound_event_status";
