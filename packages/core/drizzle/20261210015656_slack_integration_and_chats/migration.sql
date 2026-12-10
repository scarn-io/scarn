CREATE TYPE "concurrency_group_kind" AS ENUM('step', 'schedule', 'named', 'chat');--> statement-breakpoint
CREATE TYPE "concurrency_group_per" AS ENUM('workItem', 'project');--> statement-breakpoint
CREATE TYPE "outbox_message_status" AS ENUM('pending', 'sending', 'sent', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "slack_inbound_event_status" AS ENUM('received', 'started', 'followed_up', 'ignored', 'rejected', 'failed');--> statement-breakpoint
CREATE TYPE "slack_installation_status" AS ENUM('active', 'revoked');--> statement-breakpoint
ALTER TYPE "project_integration_kind" ADD VALUE 'slack';--> statement-breakpoint
ALTER TYPE "task_lifecycle_status" ADD VALUE 'waiting_for_turn' BEFORE 'queued';--> statement-breakpoint
CREATE TABLE "app"."concurrency_groups" (
	"id" uuid PRIMARY KEY,
	"project_id" uuid NOT NULL,
	"kind" "concurrency_group_kind" NOT NULL,
	"name" text NOT NULL,
	"per" "concurrency_group_per" NOT NULL,
	"max" integer,
	"waiting" integer,
	"description" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."outbox_messages" (
	"id" uuid PRIMARY KEY,
	"topic" text NOT NULL,
	"project_id" uuid,
	"schema_version" integer NOT NULL,
	"payload_json" jsonb NOT NULL,
	"dedupe_key" text NOT NULL,
	"ordering_key" text,
	"status" "outbox_message_status" DEFAULT 'pending'::"outbox_message_status" NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"claimed_until" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"last_error_code" text,
	"last_error_message" text,
	"result_json" jsonb,
	"created_at" timestamp with time zone NOT NULL,
	"sent_at" timestamp with time zone,
	CONSTRAINT "outbox_messages_schema_version_check" CHECK ("schema_version" >= 1),
	CONSTRAINT "outbox_messages_attempts_check" CHECK ("attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "app"."slack_channels" (
	"slack_integration_id" uuid,
	"team_id" text NOT NULL,
	"channel_id" text,
	CONSTRAINT "slack_channels_pkey" PRIMARY KEY("slack_integration_id","channel_id")
);
--> statement-breakpoint
CREATE TABLE "app"."slack_inbound_events" (
	"id" uuid PRIMARY KEY,
	"event_id" text NOT NULL,
	"team_id" text NOT NULL,
	"slack_user_id" text,
	"type" text NOT NULL,
	"schema_version" integer NOT NULL,
	"payload_json" jsonb NOT NULL,
	"status" "slack_inbound_event_status" DEFAULT 'received'::"slack_inbound_event_status" NOT NULL,
	"reason" text,
	"task_id" uuid,
	"received_at" timestamp with time zone NOT NULL,
	"processed_at" timestamp with time zone,
	CONSTRAINT "slack_inbound_events_schema_version_check" CHECK ("schema_version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "app"."slack_install_state_nonces" (
	"nonce" text PRIMARY KEY,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."slack_installations" (
	"id" uuid PRIMARY KEY,
	"team_id" text NOT NULL,
	"team_name" text,
	"bot_user_id" text NOT NULL,
	"app_id" text NOT NULL,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"bot_token_ciphertext" bytea,
	"bot_token_iv" bytea,
	"bot_token_auth_tag" bytea,
	"bot_token_key_version" integer,
	"credential_version" integer DEFAULT 1 NOT NULL,
	"installed_by_user_id" uuid,
	"status" "slack_installation_status" DEFAULT 'active'::"slack_installation_status" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slack_installations_token_shape_check" CHECK (("status" = 'active' and num_nonnulls("bot_token_ciphertext", "bot_token_iv", "bot_token_auth_tag", "bot_token_key_version") = 4)
        or ("status" = 'revoked' and num_nonnulls("bot_token_ciphertext", "bot_token_iv", "bot_token_auth_tag", "bot_token_key_version") = 0))
);
--> statement-breakpoint
CREATE TABLE "app"."slack_threads" (
	"id" uuid PRIMARY KEY,
	"team_id" text NOT NULL,
	"channel_id" text NOT NULL,
	"thread_ts" text NOT NULL,
	"conversation_id" uuid NOT NULL,
	"slack_integration_id" uuid NOT NULL,
	"ack_ts" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."task_concurrency_groups" (
	"task_id" uuid,
	"project_id" uuid NOT NULL,
	"concurrency_group_id" uuid,
	"scope" text NOT NULL,
	CONSTRAINT "task_concurrency_groups_pkey" PRIMARY KEY("task_id","concurrency_group_id")
);
--> statement-breakpoint
DROP INDEX "app"."task_runs_task_id_number_unique";--> statement-breakpoint
DROP INDEX "app"."tasks_conversation_id_unique";--> statement-breakpoint
ALTER TABLE "app"."automation_schedules" ADD COLUMN "concurrency_group_keys" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."conversation_messages" ADD COLUMN "author_external_json" jsonb;--> statement-breakpoint
ALTER TABLE "app"."conversation_messages" ADD COLUMN "kind" text DEFAULT 'reply' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."conversation_messages" ADD COLUMN "quote_text" text;--> statement-breakpoint
ALTER TABLE "app"."project_integrations" ADD COLUMN "slack_installation_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."project_integrations" ADD COLUMN "settings_json" jsonb;--> statement-breakpoint
ALTER TABLE "app"."projects" ADD COLUMN "chat_defaults_json" jsonb;--> statement-breakpoint
ALTER TABLE "app"."projects" ADD COLUMN "schema_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."step_definitions" ADD COLUMN "concurrency_groups_json" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."task_runs" ADD COLUMN "turn" integer;--> statement-breakpoint
ALTER TABLE "app"."task_runs" ADD COLUMN "attempt" integer;--> statement-breakpoint
ALTER TABLE "app"."task_runs" ADD COLUMN "head_commit" text;--> statement-breakpoint
-- Backfill each Task's runs in `number` order: an `initial` or
-- `continuation` run starts a new turn at attempt 1; a `retry` is the next
-- attempt of the current turn (a leading retry counts as turn 1).
UPDATE "app"."task_runs" AS r
SET "turn" = b."turn", "attempt" = b."attempt"
FROM (
  SELECT
    t."id",
    t."turn",
    row_number() OVER (PARTITION BY t."task_id", t."turn" ORDER BY t."number")::integer AS "attempt"
  FROM (
    SELECT
      "id",
      "task_id",
      "number",
      greatest(
        count(*) FILTER (WHERE "reason" <> 'retry') OVER (PARTITION BY "task_id" ORDER BY "number"),
        1
      )::integer AS "turn"
    FROM "app"."task_runs"
  ) AS t
) AS b
WHERE r."id" = b."id"
  AND (r."turn" IS DISTINCT FROM b."turn" OR r."attempt" IS DISTINCT FROM b."attempt");--> statement-breakpoint
ALTER TABLE "app"."task_runs" ALTER COLUMN "turn" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."task_runs" ALTER COLUMN "attempt" SET NOT NULL;--> statement-breakpoint
-- A Task may hold one queued or running run. Where one holds several, every
-- one but its latest (by `number`) is failed as `abandoned`, the way
-- `failWith` stores a lapsed lease, so the partial index below can be built.
UPDATE "app"."task_runs" AS r
SET
  "status" = 'abandoned',
  "completed_at" = now(),
  "claimed_by" = NULL,
  "claimed_by_user_id" = NULL,
  "claim_token" = NULL,
  "claimed_at" = NULL,
  "last_heartbeat_at" = NULL,
  "lease_expires_at" = NULL,
  "result_json" = NULL,
  "error_json" = jsonb_build_object(
    'code', 'TASK_ABANDONED',
    'message', 'Task ' || r."id" || ' stopped heartbeating before it finished',
    'leaseExpiresAt', to_char(coalesce(r."lease_expires_at", now()) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  ),
  "updated_at" = now()
WHERE r."status" IN ('queued', 'running')
  AND EXISTS (
    SELECT 1
    FROM "app"."task_runs" AS later
    WHERE later."task_id" = r."task_id"
      AND later."status" IN ('queued', 'running')
      AND later."number" > r."number"
  );--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD COLUMN "started_by_integration_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD COLUMN "chat_config_json" jsonb;--> statement-breakpoint
ALTER TABLE "app"."conversations" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "conversation_status";--> statement-breakpoint
CREATE TYPE "conversation_status" AS ENUM('working', 'queued', 'idle');--> statement-breakpoint
ALTER TABLE "app"."conversations" ALTER COLUMN "status" SET DATA TYPE "conversation_status" USING (CASE "status"
  WHEN 'agent_turn' THEN 'working'
  WHEN 'reply_pending' THEN 'queued'
  ELSE 'idle'
END)::"conversation_status";--> statement-breakpoint
ALTER TABLE "app"."task_runs" DROP COLUMN "number";--> statement-breakpoint
ALTER TABLE "app"."task_runs" DROP COLUMN "reason";--> statement-breakpoint
ALTER TABLE "app"."conversations" DROP COLUMN "closed_at";--> statement-breakpoint
CREATE UNIQUE INDEX "concurrency_groups_project_kind_name_unique" ON "app"."concurrency_groups" ("project_id","kind","name");--> statement-breakpoint
-- Backfill: every step key gets its own `step` group (`per` workItem) with
-- the limit of its latest active version, or of its latest version when none
-- is active. Every live schedule gets its own `schedule` group (`per`
-- project), named by the schedule ID, with the schedule's limit. IDs are
-- UUID v7, built from the current time and random bytes (Postgres 17 has no
-- `uuidv7()`).
INSERT INTO "app"."concurrency_groups" ("id", "project_id", "kind", "name", "per", "max", "waiting")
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
  s."project_id",
  'step',
  s."key",
  'workItem',
  CASE WHEN jsonb_typeof(s."concurrency_json") = 'object' THEN (s."concurrency_json" ->> 'max')::integer END,
  CASE WHEN jsonb_typeof(s."concurrency_json") = 'object' THEN (s."concurrency_json" ->> 'waiting')::integer END
FROM (
  SELECT DISTINCT ON ("project_id", "key") "project_id", "key", "concurrency_json"
  FROM "app"."step_definitions"
  ORDER BY "project_id", "key", ("status" = 'active') DESC, "version" DESC
) AS s
ON CONFLICT ("project_id", "kind", "name") DO NOTHING;--> statement-breakpoint
INSERT INTO "app"."concurrency_groups" ("id", "project_id", "kind", "name", "per", "max", "waiting")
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
  a."project_id",
  'schedule',
  sc."id"::text,
  'project',
  sc."concurrency_max",
  sc."concurrency_waiting"
FROM "app"."automation_schedules" AS sc
INNER JOIN "app"."automations" AS a ON a."id" = sc."automation_id"
WHERE sc."removed_at" IS NULL
ON CONFLICT ("project_id", "kind", "name") DO NOTHING;--> statement-breakpoint
-- Backfill the concurrency group memberships of every live Task (not
-- succeeded, failed or cancelled), by the rule `TaskGroup.groupsOf` applies
-- to new Tasks: a Task of a step on a work item joins the step key's `step`
-- group with its work item as scope; a Task a schedule started joins the
-- schedule's `schedule` group with scope ''. Chats and prompt Tasks join
-- none. A missing group row is created first, as the previous migration
-- does: a step key's with its latest active version's limit (else its latest
-- version's), a schedule's with its limit, soft deleted when the schedule is
-- removed. IDs are UUID v7, built from the current time and random bytes.
INSERT INTO "app"."concurrency_groups" ("id", "project_id", "kind", "name", "per", "max", "waiting")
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
  s."project_id",
  'step',
  s."key",
  'workItem',
  CASE WHEN jsonb_typeof(s."concurrency_json") = 'object' THEN (s."concurrency_json" ->> 'max')::integer END,
  CASE WHEN jsonb_typeof(s."concurrency_json") = 'object' THEN (s."concurrency_json" ->> 'waiting')::integer END
FROM (
  SELECT DISTINCT ON (sd."project_id", sd."key") sd."project_id", sd."key", sd."concurrency_json"
  FROM "app"."step_definitions" AS sd
  WHERE EXISTS (
    SELECT 1
    FROM "app"."tasks" AS t
    INNER JOIN "app"."step_definitions" AS own ON own."id" = t."step_definition_id"
    WHERE own."project_id" = sd."project_id"
      AND own."key" = sd."key"
      AND t."work_item_id" IS NOT NULL
      AND t."status" NOT IN ('succeeded', 'failed', 'cancelled')
  )
  ORDER BY sd."project_id", sd."key", (sd."status" = 'active') DESC, sd."version" DESC
) AS s
ON CONFLICT ("project_id", "kind", "name") DO NOTHING;--> statement-breakpoint
INSERT INTO "app"."concurrency_groups" ("id", "project_id", "kind", "name", "per", "max", "waiting", "deleted_at")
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
  a."project_id",
  'schedule',
  sc."id"::text,
  'project',
  sc."concurrency_max",
  sc."concurrency_waiting",
  sc."removed_at"
FROM "app"."automation_schedules" AS sc
INNER JOIN "app"."automations" AS a ON a."id" = sc."automation_id"
WHERE EXISTS (
  SELECT 1
  FROM "app"."tasks" AS t
  WHERE t."started_by_schedule_id" = sc."id"
    AND t."status" NOT IN ('succeeded', 'failed', 'cancelled')
)
ON CONFLICT ("project_id", "kind", "name") DO NOTHING;--> statement-breakpoint
INSERT INTO "app"."task_concurrency_groups" ("task_id", "project_id", "concurrency_group_id", "scope")
SELECT t."id", t."project_id", g."id", t."work_item_id"::text
FROM "app"."tasks" AS t
INNER JOIN "app"."step_definitions" AS sd ON sd."id" = t."step_definition_id"
INNER JOIN "app"."concurrency_groups" AS g
  ON g."project_id" = t."project_id" AND g."kind" = 'step' AND g."name" = sd."key"
WHERE t."work_item_id" IS NOT NULL
  AND t."status" NOT IN ('succeeded', 'failed', 'cancelled')
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "app"."task_concurrency_groups" ("task_id", "project_id", "concurrency_group_id", "scope")
SELECT t."id", t."project_id", g."id", ''
FROM "app"."tasks" AS t
INNER JOIN "app"."concurrency_groups" AS g
  ON g."project_id" = t."project_id" AND g."kind" = 'schedule' AND g."name" = t."started_by_schedule_id"::text
WHERE t."started_by_schedule_id" IS NOT NULL
  AND t."status" NOT IN ('succeeded', 'failed', 'cancelled')
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Steering messages are conversation messages (decision 21 of
-- docs/plans/conversations-never-end.md). Each `task_messages` row moves into
-- the conversation of the Task (visit) it started, as a `kind = 'steer'`
-- person message with its author, quote and `created_at`, delivered to that
-- Task's first run (turn 1, attempt 1); a Task with no run yet leaves it
-- undelivered, so its first run takes it. A Task with messages but no
-- conversation gets a new `idle` one, as `findOrOpenTaskConversation` opens.
-- The message keeps its ID, so the copy is safe to run twice.
--
-- Conversation IDs are UUID v7, built from the current time and random bytes
-- (Postgres 17 has no `uuidv7()`), as in the concurrency_groups backfill.
WITH "needing" AS MATERIALIZED (
  SELECT
    t."id" AS "task_id",
    t."project_id",
    t."work_item_id",
    t."created_at",
    max(m."created_at") AS "last_message_at",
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
    )::uuid AS "conversation_id"
  FROM "app"."tasks" AS t
  JOIN "app"."task_messages" AS m ON m."task_id" = t."id"
  WHERE t."conversation_id" IS NULL
  GROUP BY t."id", t."project_id", t."work_item_id", t."created_at"
),
"opened" AS (
  INSERT INTO "app"."conversations" ("id", "project_id", "work_item_id", "status", "created_at", "updated_at")
  SELECT "conversation_id", "project_id", "work_item_id", 'idle', "created_at", "last_message_at"
  FROM "needing"
  RETURNING "id"
)
UPDATE "app"."tasks" AS t
SET "conversation_id" = n."conversation_id"
FROM "needing" AS n
JOIN "opened" AS o ON o."id" = n."conversation_id"
WHERE t."id" = n."task_id";--> statement-breakpoint
INSERT INTO "app"."conversation_messages" (
  "id", "conversation_id", "author_kind", "author_user_id", "task_run_id",
  "delivered_to_task_run_id", "body", "grant_request_id", "kind", "quote_text", "created_at"
)
SELECT
  m."id",
  t."conversation_id",
  'person',
  m."author_user_id",
  NULL,
  (
    SELECT r."id" FROM "app"."task_runs" AS r
    WHERE r."task_id" = t."id" AND r."turn" = 1 AND r."attempt" = 1
    ORDER BY r."created_at", r."id"
    LIMIT 1
  ),
  m."body",
  NULL,
  'steer',
  m."quote_text",
  m."created_at"
FROM "app"."task_messages" AS m
JOIN "app"."tasks" AS t ON t."id" = m."task_id"
ORDER BY m."created_at", m."id"
ON CONFLICT ("id") DO NOTHING;--> statement-breakpoint
DROP TABLE "app"."task_messages";--> statement-breakpoint
UPDATE "app"."tasks"
SET "chat_config_json" = '{"instructions":null,"environment":null,"git":{"baseBranch":null,"gitCredentials":"none"},"concurrency":null,"timeoutSeconds":null,"features":{"workItems":[]}}'::jsonb
WHERE "work_item_id" IS NULL
  AND "started_by_schedule_id" IS NULL
  AND "conversation_id" IS NOT NULL
  AND "step_definition_id" IS NULL
  AND "chat_config_json" IS NULL;--> statement-breakpoint
-- A Task's `max_turns` now says whether it pauses: null is default mode, where
-- a hand-over ends the Task; a number is a `turns` Task. Before, a null fell
-- back to a hidden default (2 in a pipeline, `DEFAULT_STANDALONE_MAX_TURNS`
-- for a standalone Task), so almost every Task paused.
--
-- Tasks paused when this ships (`waiting_for_person`) keep their `max_turns`
-- and behave as `turns` Tasks until they end. Every other live Task takes its
-- step definition's value: null for a step without turns, and for a chat or
-- prompt Task with no step. Ended Tasks are history and stay as they were.
-- Safe to run twice.
UPDATE "app"."tasks" AS t
SET "max_turns" = (
  SELECT sd."max_turns"
  FROM "app"."step_definitions" AS sd
  WHERE sd."id" = t."step_definition_id"
)
WHERE t."status" IN (
  'waiting_for_concurrency_slot',
  'waiting_for_work',
  'queued',
  'running'
);--> statement-breakpoint
-- `retry[].maxAttempts` counted the retries after a turn's first attempt; it
-- now counts every attempt, the first included. Bring every v1 row to v2 by
-- adding 1 to each numeric `maxAttempts` (a stored 0, "no retry", becomes 1).
-- Safe to run twice: only `schema_version = 1` rows are rewritten. The v1
-- readers apply the same +1, so rows written by v1 code during the deploy
-- still read correctly.
--
-- `pipeline_graph_versions.content_hash` is left as published: the hash is of
-- the pushed document, so re-publishing the same (old-meaning) document
-- matches it and keeps this migrated version.
CREATE FUNCTION "app"."scarn_retry_plus_one"(retry jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN jsonb_typeof(retry) <> 'array' THEN retry
    ELSE COALESCE(
      (
        SELECT jsonb_agg(
          CASE
            WHEN jsonb_typeof(entry -> 'maxAttempts') = 'number'
              THEN jsonb_set(entry, '{maxAttempts}', to_jsonb((entry ->> 'maxAttempts')::numeric + 1))
            ELSE entry
          END
          ORDER BY position
        )
        FROM jsonb_array_elements(retry) WITH ORDINALITY AS r(entry, position)
      ),
      '[]'::jsonb
    )
  END
$$;--> statement-breakpoint
UPDATE "app"."step_definitions"
SET
  "retry_json" = "app"."scarn_retry_plus_one"("retry_json"),
  "schema_version" = 2
WHERE "schema_version" = 1;--> statement-breakpoint
UPDATE "app"."tasks"
SET
  "retry_json" = CASE
    WHEN "retry_json" IS NULL THEN NULL
    ELSE "app"."scarn_retry_plus_one"("retry_json")
  END,
  "schema_version" = 2
WHERE "schema_version" = 1;--> statement-breakpoint
UPDATE "app"."pipeline_graph_versions" AS v
SET
  "definition_json" = CASE
    WHEN jsonb_typeof(v."definition_json" -> 'nodes') <> 'object' THEN v."definition_json"
    ELSE jsonb_set(
      v."definition_json",
      '{nodes}',
      COALESCE(
        (
          SELECT jsonb_object_agg(
            id,
            CASE
              WHEN jsonb_typeof(node) = 'object' AND node ->> 'kind' = 'step' AND node ? 'retry'
                THEN jsonb_set(node, '{retry}', "app"."scarn_retry_plus_one"(node -> 'retry'))
              ELSE node
            END
          )
          FROM jsonb_each(v."definition_json" -> 'nodes') AS n(id, node)
        ),
        '{}'::jsonb
      )
    )
  END,
  "schema_version" = 2
WHERE v."schema_version" = 1;--> statement-breakpoint
DROP FUNCTION "app"."scarn_retry_plus_one"(jsonb);--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_messages_topic_dedupe_key_unique" ON "app"."outbox_messages" ("topic","dedupe_key");--> statement-breakpoint
CREATE INDEX "outbox_messages_status_next_attempt_at_idx" ON "app"."outbox_messages" ("status","next_attempt_at");--> statement-breakpoint
CREATE INDEX "outbox_messages_ordering_key_created_at_idx" ON "app"."outbox_messages" ("ordering_key","created_at") WHERE "ordering_key" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "outbox_messages_project_id_idx" ON "app"."outbox_messages" ("project_id");--> statement-breakpoint
CREATE INDEX "project_integrations_slack_installation_id_idx" ON "app"."project_integrations" ("slack_installation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "slack_channels_team_channel_unique" ON "app"."slack_channels" ("team_id","channel_id");--> statement-breakpoint
CREATE UNIQUE INDEX "slack_inbound_events_event_id_unique" ON "app"."slack_inbound_events" ("event_id");--> statement-breakpoint
CREATE INDEX "slack_inbound_events_received_idx" ON "app"."slack_inbound_events" ("received_at") WHERE "status" = 'received';--> statement-breakpoint
CREATE INDEX "slack_inbound_events_received_at_idx" ON "app"."slack_inbound_events" ("received_at");--> statement-breakpoint
CREATE INDEX "slack_install_state_nonces_expires_at_idx" ON "app"."slack_install_state_nonces" ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "slack_installations_team_id_unique" ON "app"."slack_installations" ("team_id");--> statement-breakpoint
CREATE UNIQUE INDEX "slack_threads_team_channel_thread_unique" ON "app"."slack_threads" ("team_id","channel_id","thread_ts");--> statement-breakpoint
CREATE INDEX "slack_threads_conversation_id_idx" ON "app"."slack_threads" ("conversation_id");--> statement-breakpoint
CREATE INDEX "slack_threads_slack_integration_id_idx" ON "app"."slack_threads" ("slack_integration_id");--> statement-breakpoint
CREATE INDEX "task_concurrency_groups_group_scope_idx" ON "app"."task_concurrency_groups" ("concurrency_group_id","scope");--> statement-breakpoint
CREATE UNIQUE INDEX "task_runs_task_id_turn_attempt_unique" ON "app"."task_runs" ("task_id","turn","attempt");--> statement-breakpoint
CREATE UNIQUE INDEX "task_runs_task_id_live_unique" ON "app"."task_runs" ("task_id") WHERE "status" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "tasks_conversation_id_created_at_idx" ON "app"."tasks" ("conversation_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_conversation_id_live_unique" ON "app"."tasks" ("conversation_id") WHERE "status" in ('waiting_for_work', 'queued', 'running', 'waiting_for_person');--> statement-breakpoint
CREATE UNIQUE INDEX "tasks_conversation_id_waiting_unique" ON "app"."tasks" ("conversation_id") WHERE "status" not in ('waiting_for_work', 'queued', 'running', 'waiting_for_person', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE INDEX "tasks_started_by_integration_id_idx" ON "app"."tasks" ("started_by_integration_id");--> statement-breakpoint
ALTER TABLE "app"."concurrency_groups" ADD CONSTRAINT "concurrency_groups_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."outbox_messages" ADD CONSTRAINT "outbox_messages_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."project_integrations" ADD CONSTRAINT "project_integrations_qXeE840mAlNY_fkey" FOREIGN KEY ("slack_installation_id") REFERENCES "app"."slack_installations"("id") ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE "app"."slack_channels" ADD CONSTRAINT "slack_channels_sohFXUq8Qgrp_fkey" FOREIGN KEY ("slack_integration_id") REFERENCES "app"."project_integrations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."slack_inbound_events" ADD CONSTRAINT "slack_inbound_events_task_id_tasks_id_fkey" FOREIGN KEY ("task_id") REFERENCES "app"."tasks"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."slack_threads" ADD CONSTRAINT "slack_threads_conversation_id_conversations_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "app"."conversations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."slack_threads" ADD CONSTRAINT "slack_threads_slack_integration_id_project_integrations_id_fkey" FOREIGN KEY ("slack_integration_id") REFERENCES "app"."project_integrations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."task_concurrency_groups" ADD CONSTRAINT "task_concurrency_groups_task_id_tasks_id_fkey" FOREIGN KEY ("task_id") REFERENCES "app"."tasks"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."task_concurrency_groups" ADD CONSTRAINT "task_concurrency_groups_project_id_projects_id_fkey" FOREIGN KEY ("project_id") REFERENCES "app"."projects"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "app"."task_concurrency_groups" ADD CONSTRAINT "task_concurrency_groups_TGr5tzLi8MBz_fkey" FOREIGN KEY ("concurrency_group_id") REFERENCES "app"."concurrency_groups"("id");--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD CONSTRAINT "tasks_started_by_integration_id_project_integrations_id_fkey" FOREIGN KEY ("started_by_integration_id") REFERENCES "app"."project_integrations"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "app"."conversation_messages" ADD CONSTRAINT "conversation_messages_kind_check" CHECK ("kind" in ('reply', 'steer'));--> statement-breakpoint
ALTER TABLE "app"."conversation_messages" ADD CONSTRAINT "conversation_messages_author_check" CHECK (case "author_kind"
        when 'agent' then "author_user_id" is null and "author_external_json" is null
        when 'person' then ("author_user_id" is null) <> ("author_external_json" is null)
        else "author_user_id" is not null and "author_external_json" is null
      end);--> statement-breakpoint
ALTER TABLE "app"."projects" ADD CONSTRAINT "projects_schema_version_check" CHECK ("schema_version" >= 1);--> statement-breakpoint
ALTER TABLE "app"."tasks" ADD CONSTRAINT "tasks_chat_config_conversation_check" CHECK ("chat_config_json" IS NULL OR "conversation_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "app"."project_integrations" DROP CONSTRAINT "project_integrations_kind_installation_check", ADD CONSTRAINT "project_integrations_kind_installation_check" CHECK (("kind" = 'github_app') = ("installation_id" IS NOT NULL) AND ("kind"::text = 'slack') = ("slack_installation_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "app"."tasks" DROP CONSTRAINT "tasks_owner_check", ADD CONSTRAINT "tasks_owner_check" CHECK ("work_item_id" IS NOT NULL OR "conversation_id" IS NOT NULL OR "started_by_schedule_id" IS NOT NULL OR "started_by_integration_id" IS NOT NULL);--> statement-breakpoint
DROP TYPE "task_run_reason";