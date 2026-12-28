DELETE FROM "app"."outbox_messages" WHERE "topic" = 'slack.message';--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" DROP CONSTRAINT "pipeline_runs_started_by_slack_thread_id_slack_threads_id_fkey";--> statement-breakpoint
DROP TABLE "app"."slack_channels";--> statement-breakpoint
DROP TABLE "app"."slack_threads";--> statement-breakpoint
DROP INDEX "app"."pipeline_runs_started_by_slack_thread_id_idx";--> statement-breakpoint
ALTER TABLE "app"."automation_event_rules" ADD COLUMN "concurrency_key_json" jsonb;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" ADD COLUMN "admission_scope" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."standalone_conversation_turns" ADD COLUMN "admission_scope" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" DROP COLUMN "started_by_slack_thread_id";--> statement-breakpoint
ALTER TABLE "app"."pipeline_runs" DROP COLUMN "started_by_slack_event_id";--> statement-breakpoint
ALTER TABLE "app"."inbound_events" ALTER COLUMN "source" DROP DEFAULT;--> statement-breakpoint
UPDATE "app"."project_integrations" SET "external_scope_json" = jsonb_build_object('teamId', "external_scope_json"->'teamId') WHERE "kind" = 'slack';
