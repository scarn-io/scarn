-- Decision 15 of docs/plans/pipelines-without-work-items.md (ADR 0026): a
-- preprod wipe of all pipeline data; every project re-pushes from source.
-- Deleted: pipeline runs and everything under them, the Tasks of step
-- definitions and schedules (pipeline step Tasks, scheduled Tasks, Tasks
-- started from a step, and their follow-ups, which copy the step) with their
-- Task runs, conversations only those Tasks used, their notifications,
-- pipeline graphs and versions, step definitions and versions, automations
-- with their versions, schedules and work item attachments, and the schedule
-- concurrency groups. Kept: work items, comments (former question comments
-- stay as plain comments), chats and their conversations, integrations.
-- Kept rows that point at a deleted row by a SET NULL key (a comment's
-- authoring Task, a work item's closing Task, a chat started by an
-- automation) lose only that pointer.
CREATE TEMP TABLE "wiped_tasks" AS
SELECT t."id", t."project_id", t."conversation_id"
FROM "app"."tasks" AS t
WHERE t."step_definition_id" IS NOT NULL
  OR t."started_by_schedule_id" IS NOT NULL
  OR EXISTS (SELECT 1 FROM "app"."node_visits" AS v WHERE v."task_id" = t."id");--> statement-breakpoint
CREATE TEMP TABLE "wiped_conversations" AS
SELECT DISTINCT w."conversation_id" AS "id"
FROM "wiped_tasks" AS w
WHERE w."conversation_id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "app"."tasks" AS t
    WHERE t."conversation_id" = w."conversation_id"
      AND t."id" NOT IN (SELECT "id" FROM "wiped_tasks")
  );--> statement-breakpoint
INSERT INTO "app"."storage_sweeps" ("id", "project_id", "task_run_id", "not_before")
SELECT
  encode(
    set_bit(
      set_bit(
        overlay(
          uuid_send(gen_random_uuid())
          PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
          FROM 1 FOR 6
        ),
        52, 1
      ),
      53, 1
    ),
    'hex'
  )::uuid,
  r."project_id",
  r."id",
  now() + interval '1 hour'
FROM "app"."task_runs" AS r
WHERE r."task_id" IN (SELECT "id" FROM "wiped_tasks");--> statement-breakpoint
DELETE FROM "app"."user_notifications"
WHERE "pipeline_execution_id" IS NOT NULL
  OR "task_id" IN (SELECT "id" FROM "wiped_tasks");--> statement-breakpoint
UPDATE "app"."tasks" SET "previous_task_id" = NULL
WHERE "previous_task_id" IN (SELECT "id" FROM "wiped_tasks");--> statement-breakpoint
DELETE FROM "app"."pipeline_runs";--> statement-breakpoint
DELETE FROM "app"."tasks" WHERE "id" IN (SELECT "id" FROM "wiped_tasks");--> statement-breakpoint
DELETE FROM "app"."conversations" WHERE "id" IN (SELECT "id" FROM "wiped_conversations");--> statement-breakpoint
DELETE FROM "app"."automations";--> statement-breakpoint
DELETE FROM "app"."concurrency_groups" AS g
WHERE g."kind" = 'schedule'
  AND NOT EXISTS (
    SELECT 1 FROM "app"."task_concurrency_groups" AS m
    WHERE m."concurrency_group_id" = g."id"
  );--> statement-breakpoint
DELETE FROM "app"."pipeline_graphs";--> statement-breakpoint
DELETE FROM "app"."step_definitions";--> statement-breakpoint
DROP TABLE "wiped_conversations";--> statement-breakpoint
DROP TABLE "wiped_tasks";--> statement-breakpoint
-- Decision 17 of docs/plans/slack-mention-pipelines.md: a preprod wipe of
-- Slack chat data. Deleted: every Slack thread, the Tasks a Slack
-- integration started (follow-ups copy the starter, so they are included)
-- with their Task runs, the conversations only those Tasks used, their
-- notifications, the unsent `slack.message` outbox rows, and the Slack
-- integrations' chat concurrency groups (`chat` / `integration:<id>`).
-- Kept: Slack installations, integrations, channel mappings and inbound
-- events (an event's Task pointer is set null).
CREATE TEMP TABLE "wiped_slack_tasks" AS
SELECT t."id", t."conversation_id"
FROM "app"."tasks" AS t
WHERE t."started_by_integration_id" IS NOT NULL;--> statement-breakpoint
CREATE TEMP TABLE "wiped_slack_conversations" AS
SELECT DISTINCT c."id"
FROM (
  SELECT w."conversation_id" AS "id" FROM "wiped_slack_tasks" AS w
  UNION
  SELECT s."conversation_id" AS "id" FROM "app"."slack_threads" AS s
) AS c
WHERE c."id" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM "app"."tasks" AS t
    WHERE t."conversation_id" = c."id"
      AND t."id" NOT IN (SELECT "id" FROM "wiped_slack_tasks")
  );--> statement-breakpoint
INSERT INTO "app"."storage_sweeps" ("id", "project_id", "task_run_id", "not_before")
SELECT
  encode(
    set_bit(
      set_bit(
        overlay(
          uuid_send(gen_random_uuid())
          PLACING substring(int8send(floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint) FROM 3)
          FROM 1 FOR 6
        ),
        52, 1
      ),
      53, 1
    ),
    'hex'
  )::uuid,
  r."project_id",
  r."id",
  now() + interval '1 hour'
FROM "app"."task_runs" AS r
WHERE r."task_id" IN (SELECT "id" FROM "wiped_slack_tasks");--> statement-breakpoint
DELETE FROM "app"."user_notifications"
WHERE "task_id" IN (SELECT "id" FROM "wiped_slack_tasks");--> statement-breakpoint
UPDATE "app"."tasks" SET "previous_task_id" = NULL
WHERE "previous_task_id" IN (SELECT "id" FROM "wiped_slack_tasks")
  AND "id" NOT IN (SELECT "id" FROM "wiped_slack_tasks");--> statement-breakpoint
DELETE FROM "app"."slack_threads";--> statement-breakpoint
DELETE FROM "app"."tasks" WHERE "id" IN (SELECT "id" FROM "wiped_slack_tasks");--> statement-breakpoint
DELETE FROM "app"."conversations" WHERE "id" IN (SELECT "id" FROM "wiped_slack_conversations");--> statement-breakpoint
DELETE FROM "app"."outbox_messages"
WHERE "topic" = 'slack.message'
  AND "status" IN ('pending', 'sending');--> statement-breakpoint
DELETE FROM "app"."concurrency_groups" AS g
WHERE g."kind" = 'chat'
  AND g."name" LIKE 'integration:%'
  AND NOT EXISTS (
    SELECT 1 FROM "app"."task_concurrency_groups" AS m
    WHERE m."concurrency_group_id" = g."id"
  );--> statement-breakpoint
DROP TABLE "wiped_slack_conversations";--> statement-breakpoint
DROP TABLE "wiped_slack_tasks";--> statement-breakpoint
ALTER TABLE "app"."node_visits" DROP CONSTRAINT "node_visits_task_id_tasks_id_fk";--> statement-breakpoint
ALTER TABLE "app"."slack_threads" DROP CONSTRAINT "slack_threads_conversation_id_conversations_id_fkey";--> statement-breakpoint
DROP INDEX "app"."slack_threads_conversation_id_idx";--> statement-breakpoint
ALTER TABLE "app"."conversations" ADD COLUMN "key" text;--> statement-breakpoint
ALTER TABLE "app"."node_visit_questions" ADD COLUMN "body" text NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."node_visit_questions" ADD COLUMN "answer_body" text;--> statement-breakpoint
ALTER TABLE "app"."node_visits" ADD COLUMN "conversation_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "input_json" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "output_json" jsonb;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "started_by_schedule_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "scheduled_for" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "started_by_slack_thread_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "started_by_slack_event_id" text;--> statement-breakpoint
ALTER TABLE "app"."slack_inbound_events" ADD COLUMN "sender_name" text;--> statement-breakpoint
ALTER TABLE "app"."slack_inbound_events" ADD COLUMN "pipeline_run_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."slack_inbound_events" ADD COLUMN "also_matched" text[];--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD COLUMN "pipeline_run_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."project_integrations" DROP COLUMN "settings_json";--> statement-breakpoint
ALTER TABLE "app"."slack_threads" DROP COLUMN "conversation_id";--> statement-breakpoint
ALTER TABLE "app"."node_visit_questions" ALTER COLUMN "comment_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ALTER COLUMN "work_item_id" DROP NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_project_id_key_unique" ON "app"."conversations" ("project_id","key");--> statement-breakpoint
CREATE INDEX "node_visits_conversation_id_idx" ON "app"."node_visits" ("conversation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "pipeline_runs_started_by_schedule_id_scheduled_for_unique" ON "app"."pipeline_runs" ("started_by_schedule_id","scheduled_for");--> statement-breakpoint
CREATE INDEX "pipeline_runs_completed_at_idx" ON "app"."pipeline_runs" ("completed_at");--> statement-breakpoint
CREATE INDEX "pipeline_runs_started_by_slack_thread_id_idx" ON "app"."pipeline_runs" ("started_by_slack_thread_id");--> statement-breakpoint
CREATE INDEX "tasks_pipeline_run_id_idx" ON "app"."tasks" ("pipeline_run_id");--> statement-breakpoint
ALTER TABLE "app"."node_visits" ADD CONSTRAINT "node_visits_task_id_tasks_id_fkey" FOREIGN KEY ("task_id") REFERENCES "app"."tasks"("id");--> statement-breakpoint
ALTER TABLE "app"."node_visits" ADD CONSTRAINT "node_visits_conversation_id_conversations_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "app"."conversations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD CONSTRAINT "pipeline_runs_uIEWWDMb7ayW_fkey" FOREIGN KEY ("started_by_schedule_id") REFERENCES "app"."automation_schedules"("id");--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD CONSTRAINT "pipeline_runs_started_by_slack_thread_id_slack_threads_id_fkey" FOREIGN KEY ("started_by_slack_thread_id") REFERENCES "app"."slack_threads"("id");--> statement-breakpoint
ALTER TABLE "app"."slack_inbound_events" ADD CONSTRAINT "slack_inbound_events_pipeline_run_id_pipeline_runs_id_fkey" FOREIGN KEY ("pipeline_run_id") REFERENCES "app"."pipeline_runs"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD CONSTRAINT "tasks_pipeline_run_id_pipeline_runs_id_fkey" FOREIGN KEY ("pipeline_run_id") REFERENCES "app"."pipeline_runs"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."tasks" DROP CONSTRAINT "tasks_owner_check", ADD CONSTRAINT "tasks_owner_check" CHECK ("work_item_id" IS NOT NULL OR "conversation_id" IS NOT NULL OR "started_by_schedule_id" IS NOT NULL OR "started_by_integration_id" IS NOT NULL OR "pipeline_run_id" IS NOT NULL);