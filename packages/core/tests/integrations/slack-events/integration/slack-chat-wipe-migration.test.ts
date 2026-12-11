/**
 * The `slack_threads_own_runs` migration wipes Slack chat data (decision 17
 * of `docs/plans/slack-mention-pipelines.md`): Slack threads, the Tasks a
 * Slack integration started with their conversations, unsent `slack.message`
 * outbox rows and the integrations' chat concurrency groups go;
 * installations, integrations, channel mappings, inbound events and other
 * chats stay. Applies the core migrations before it to a scratch database,
 * seeds rows, then applies it, the way `drizzle-kit migrate` would.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import pg from "pg";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  findMigrationStatement,
  migrationStatements,
} from "tests/lib/db/core-migrations";

const target = findMigrationStatement('CREATE TEMP TABLE "wiped_slack_tasks"');

const databaseName = `slack_chat_wipe_migration_${crypto.randomUUID().replaceAll("-", "")}`;
let admin: pg.Client | undefined;
let db: pg.Client;
let databaseCreated = false;

const applyAll = async (statements: string[]) => {
  for (const statement of statements) {
    await db.query(statement);
  }
};

beforeAll(async () => {
  const url = new URL(await getTestDatabaseUrl());
  admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  databaseCreated = true;
  url.pathname = `/${databaseName}`;
  db = new pg.Client({ connectionString: url.toString() });
  await db.connect();
  for (const folder of target.earlierFolders) {
    await applyAll(migrationStatements(folder));
  }
  await applyAll(target.statements.slice(0, target.index));
}, 60_000);

afterAll(async () => {
  if (databaseCreated) await db.end();
  if (admin) {
    if (databaseCreated) {
      await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
    }
    await admin.end();
  }
});

const projectId = createUuidV7();
const installationId = createUuidV7();
const integrationId = createUuidV7();

const insertConversation = async () => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.conversations (id, project_id, status) VALUES ($1, $2, 'idle')`,
    [id, projectId],
  );
  return id;
};

const insertTask = async (task: {
  conversationId: string;
  startedByIntegrationId?: string;
  previousTaskId?: string;
}) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.tasks (id, project_id, started_by_integration_id, previous_task_id,
       kind, status, prompt, schema_version, conversation_id)
     VALUES ($1, $2, $3, $4, 'agent', 'succeeded', 'Answer it.', 2, $5)`,
    [
      id,
      projectId,
      task.startedByIntegrationId ?? null,
      task.previousTaskId ?? null,
      task.conversationId,
    ],
  );
  return id;
};

const insertConcurrencyGroup = async (name: string) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.concurrency_groups (id, project_id, kind, name, per, max, waiting)
     VALUES ($1, $2, 'chat', $3, 'project', 1, 0)`,
    [id, projectId, name],
  );
  return id;
};

const insertOutboxMessage = async (topic: string, status: string) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.outbox_messages (id, topic, project_id, schema_version, payload_json,
       dedupe_key, status, next_attempt_at, expires_at, created_at)
     VALUES ($1, $2, $3, 1, '{}', $4, $5, now(), now() + interval '1 day', now())`,
    [id, topic, projectId, `dedupe-${id}`, status],
  );
  return id;
};

const count = async (table: string, where = "true", params: unknown[] = []) =>
  Number(
    (
      await db.query<{ n: string }>(
        `SELECT count(*) AS n FROM app.${table} WHERE ${where}`,
        params,
      )
    ).rows[0]?.n,
  );

describe("slack_threads_own_runs migration", () => {
  test("wipes Slack chat data and keeps installations, integrations, channels and events", async () => {
    await db.query(
      `INSERT INTO app.projects (id, name, slug, git_url, created_by_user_id, org_id)
       VALUES ($1, 'Migration', 'migration', 'https://example.com/repo.git', $2, $3)`,
      [projectId, createUuidV7(), createUuidV7()],
    );
    await db.query(
      `INSERT INTO app.slack_installations (id, team_id, bot_user_id, app_id, status)
       VALUES ($1, 'T0EXAMPLE', 'U0BOT', 'A0APP', 'revoked')`,
      [installationId],
    );
    await db.query(
      `INSERT INTO app.project_integrations (id, project_id, kind, slack_installation_id,
         external_scope_json, settings_json, schema_version)
       VALUES ($1, $2, 'slack', $3, '{}', '{}', 1)`,
      [integrationId, projectId, installationId],
    );
    await db.query(
      `INSERT INTO app.slack_channels (slack_integration_id, team_id, channel_id)
       VALUES ($1, 'T0EXAMPLE', 'C0GENERAL')`,
      [integrationId],
    );

    const slackConversation = await insertConversation();
    const slackTask = await insertTask({
      conversationId: slackConversation,
      startedByIntegrationId: integrationId,
    });
    const slackFollowUp = await insertTask({
      conversationId: slackConversation,
      startedByIntegrationId: integrationId,
      previousTaskId: slackTask,
    });
    const slackTaskRun = createUuidV7();
    await db.query(
      `INSERT INTO app.task_runs (id, task_id, project_id, status, turn, attempt)
       VALUES ($1, $2, $3, 'succeeded', 1, 1)`,
      [slackTaskRun, slackTask, projectId],
    );
    await db.query(
      `INSERT INTO app.slack_threads (id, team_id, channel_id, thread_ts, conversation_id,
         slack_integration_id)
       VALUES ($1, 'T0EXAMPLE', 'C0GENERAL', '1765300000.000100', $2, $3)`,
      [createUuidV7(), slackConversation, integrationId],
    );
    const eventId = createUuidV7();
    await db.query(
      `INSERT INTO app.slack_inbound_events (id, event_id, team_id, type, schema_version,
         payload_json, status, task_id, received_at)
       VALUES ($1, 'Ev0EXAMPLE', 'T0EXAMPLE', 'app_mention', 1, '{}', 'started', $2, now())`,
      [eventId, slackTask],
    );

    const chatConversation = await insertConversation();
    const chat = await insertTask({ conversationId: chatConversation });

    const integrationGroup = await insertConcurrencyGroup(
      `integration:${integrationId}`,
    );
    await db.query(
      `INSERT INTO app.task_concurrency_groups (task_id, project_id, concurrency_group_id, scope)
       VALUES ($1, $2, $3, 'project')`,
      [slackTask, projectId, integrationGroup],
    );
    const projectGroup = await insertConcurrencyGroup("project");

    const pendingSlackMessage = await insertOutboxMessage(
      "slack.message",
      "pending",
    );
    const sentSlackMessage = await insertOutboxMessage("slack.message", "sent");
    const otherPending = await insertOutboxMessage("email.send", "pending");

    await applyAll(target.statements.slice(target.index));

    expect(
      await count("slack_installations", "id = $1", [installationId]),
    ).toBe(1);
    expect(
      await count("project_integrations", "id = $1", [integrationId]),
    ).toBe(1);
    expect(
      await count("slack_channels", "slack_integration_id = $1", [
        integrationId,
      ]),
    ).toBe(1);
    expect(
      await count("slack_inbound_events", "id = $1 AND task_id IS NULL", [
        eventId,
      ]),
    ).toBe(1);
    expect(await count("tasks", "id = $1", [chat])).toBe(1);
    expect(await count("conversations", "id = $1", [chatConversation])).toBe(1);
    expect(await count("concurrency_groups", "id = $1", [projectGroup])).toBe(
      1,
    );
    expect(
      await count("outbox_messages", "id = ANY($1)", [
        [sentSlackMessage, otherPending],
      ]),
    ).toBe(2);

    expect(await count("slack_threads")).toBe(0);
    expect(
      await count("tasks", "id = ANY($1)", [[slackTask, slackFollowUp]]),
    ).toBe(0);
    expect(await count("conversations", "id = $1", [slackConversation])).toBe(
      0,
    );
    expect(await count("task_runs", "id = $1", [slackTaskRun])).toBe(0);
    expect(
      await count("storage_sweeps", "task_run_id = $1", [slackTaskRun]),
    ).toBe(1);
    expect(
      await count("concurrency_groups", "id = $1", [integrationGroup]),
    ).toBe(0);
    expect(
      await count("outbox_messages", "id = $1", [pendingSlackMessage]),
    ).toBe(0);
  });
});
