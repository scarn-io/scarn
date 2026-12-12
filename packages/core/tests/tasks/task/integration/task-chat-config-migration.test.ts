/**
 * The `task_chat_config` migration marks the chats that exist today (a
 * conversation, no work item, no schedule, no step definition), their
 * follow-ups too, with the built-in chat config, and leaves every other
 * Task unmarked. Applies the core migrations before it to a scratch
 * database, seeds rows, then applies it, the way `drizzle-kit migrate`
 * would.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import pg from "pg";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { BUILT_IN_CHAT_CONFIG } from "@/conversations/chat-config/domain/chat-config";
import { readStoredTaskRunFacts } from "@/tasks/task/contracts/task-stored";
import {
  findMigrationStatement,
  migrationStatements,
} from "tests/lib/db/core-migrations";

const MARKER = 'SET "chat_config_json" = \'';

const target = findMigrationStatement(MARKER);

const databaseName = `task_chat_config_migration_${crypto.randomUUID().replaceAll("-", "")}`;
let admin: pg.Client | undefined;
let db: pg.Client;
let databaseCreated = false;

const applyAll = async (statements: string[]) => {
  for (const statement of statements) {
    await db.query(statement);
  }
};

/** Applies the rest of the migration holding `MARKER`, from that statement on. */
const applyTarget = () => applyAll(target.statements.slice(target.index));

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
const workItemId = createUuidV7();
const stepDefinitionId = createUuidV7();
const scheduleId = createUuidV7();

const insertConversation = async (onWorkItem: boolean) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.conversations (id, project_id, work_item_id, status)
     VALUES ($1, $2, $3, 'idle')`,
    [id, projectId, onWorkItem ? workItemId : null],
  );
  return id;
};

const insertTask = async (task: {
  conversationId: string | null;
  workItemId?: string;
  stepDefinitionId?: string;
  scheduleId?: string;
  previousTaskId?: string;
}) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.tasks (id, project_id, work_item_id, step_definition_id, started_by_schedule_id,
       scheduled_for, previous_task_id, kind, status, prompt, schema_version, conversation_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'agent', 'succeeded', 'Answer it.', 2, $8)`,
    [
      id,
      projectId,
      task.workItemId ?? null,
      task.stepDefinitionId ?? null,
      task.scheduleId ?? null,
      task.scheduleId ? new Date().toISOString() : null,
      task.previousTaskId ?? null,
      task.conversationId,
    ],
  );
  return id;
};

const chatConfigOf = async (taskId: string) =>
  (
    await db.query<{ chat_config_json: unknown }>(
      `SELECT chat_config_json FROM app.tasks WHERE id = $1`,
      [taskId],
    )
  ).rows[0]?.chat_config_json;

describe("task_chat_config migration", () => {
  test("marks chats and their follow-ups with the built-in config and nothing else", async () => {
    await db.query(
      `INSERT INTO app.projects (id, name, slug, git_url, created_by_user_id, org_id)
       VALUES ($1, 'Migration', 'migration', 'https://example.com/repo.git', $2, $3)`,
      [projectId, createUuidV7(), createUuidV7()],
    );
    await db.query(
      `INSERT INTO app.work_items (id, project_id, platform, platform_key, title)
       VALUES ($1, $2, 'scarn', 'SCARN-1', 'Fix it')`,
      [workItemId, projectId],
    );
    await db.query(
      `INSERT INTO app.step_definitions (id, project_id, key, name, prompt, version, kind,
         input_schema_json, schema_version, status)
       VALUES ($1, $2, 'summarize', 'Summarize', 'Summarize it.', 1, 'user_defined', '{}', 1, 'active')`,
      [stepDefinitionId, projectId],
    );
    const automationId = createUuidV7();
    await db.query(
      `INSERT INTO app.automations (id, project_id, key, scope, enabled)
       VALUES ($1, $2, 'nightly', 'project', true)`,
      [automationId, projectId],
    );
    await db.query(
      `INSERT INTO app.automation_schedules (id, automation_id, key, cron, timezone,
         concurrency_max, concurrency_waiting, next_run_at)
       VALUES ($1, $2, 'poll', '0 * * * *', 'UTC', 1, 0, '2030-01-01T00:00:00Z')`,
      [scheduleId, automationId],
    );

    const chatConversation = await insertConversation(false);
    const chat = await insertTask({ conversationId: chatConversation });
    const chatFollowUp = await insertTask({
      conversationId: chatConversation,
      previousTaskId: chat,
    });

    const stepConversation = await insertConversation(false);
    const stepTask = await insertTask({
      conversationId: stepConversation,
      stepDefinitionId,
    });
    const stepFollowUp = await insertTask({
      conversationId: stepConversation,
      stepDefinitionId,
      previousTaskId: stepTask,
    });

    const workItemTask = await insertTask({
      conversationId: await insertConversation(true),
      workItemId,
    });
    const scheduledTask = await insertTask({
      conversationId: await insertConversation(false),
      stepDefinitionId,
      scheduleId,
    });
    const noConversation = await insertTask({
      conversationId: null,
      workItemId,
    });

    await applyTarget();

    const backfilled = { ...BUILT_IN_CHAT_CONFIG, features: { workItems: [] } };
    expect(await chatConfigOf(chat)).toEqual(backfilled);
    expect(await chatConfigOf(chatFollowUp)).toEqual(backfilled);
    for (const unmarked of [
      stepTask,
      stepFollowUp,
      workItemTask,
      scheduledTask,
      noConversation,
    ]) {
      expect(await chatConfigOf(unmarked)).toBeNull();
    }

    const read = readStoredTaskRunFacts(2, {
      grants: [],
      environmentSelectionJson: null,
      chatConfigJson: await chatConfigOf(chat),
    });
    expect(read.success && read.value.chatConfig).toEqual(BUILT_IN_CHAT_CONFIG);

    const rejected = await db
      .query(
        `UPDATE app.tasks SET chat_config_json = '{}'::jsonb WHERE id = $1`,
        [noConversation],
      )
      .then(() => null)
      .catch(String);
    expect(rejected).toContain("tasks_chat_config_conversation_check");
  });
});
