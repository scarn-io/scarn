/**
 * The `task_messages_into_conversations` migration moves each steered
 * visit's `task_messages` into its Task's conversation as `kind = 'steer'`
 * person messages, delivered to the Task's first run, and drops the table.
 * Applies the core migrations before it to a scratch database, seeds rows,
 * then applies it, the way `drizzle-kit migrate` would.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import pg from "pg";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  findMigrationStatement,
  migrationStatements,
} from "tests/lib/db/core-migrations";

const MARKER = "Steering messages are conversation messages";

const target = findMigrationStatement(MARKER);

const databaseName = `task_messages_migration_${crypto.randomUUID().replaceAll("-", "")}`;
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

const at = (minute: number) =>
  new Date(Date.UTC(2026, 10, 1, 12, minute)).toISOString();

const projectId = createUuidV7();
const workItemId = createUuidV7();
const ada = createUuidV7();
const grace = createUuidV7();

const insertTask = async (conversationId: string | null) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.tasks (id, project_id, work_item_id, kind, status, prompt, schema_version, conversation_id, created_at)
     VALUES ($1, $2, $3, 'agent', 'succeeded', 'Fix it.', 2, $4, $5)`,
    [id, projectId, workItemId, conversationId, at(0)],
  );
  return id;
};

const insertRun = async (
  taskId: string,
  turn: number,
  attempt: number,
  minute: number,
) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.task_runs (id, task_id, project_id, work_item_id, status, turn, attempt, created_at)
     VALUES ($1, $2, $3, $4, 'succeeded', $5, $6, $7)`,
    [id, taskId, projectId, workItemId, turn, attempt, at(minute)],
  );
  return id;
};

const insertTaskMessage = async (
  taskId: string,
  author: string,
  body: string,
  quoteText: string | null,
  minute: number,
) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.task_messages (id, task_id, author_user_id, body, quote_text, created_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [id, taskId, author, body, quoteText, at(minute)],
  );
  return id;
};

type MessageRow = {
  id: string;
  author_kind: string;
  author_user_id: string | null;
  task_run_id: string | null;
  delivered_to_task_run_id: string | null;
  body: string;
  kind: string;
  quote_text: string | null;
  created_at: string;
};

const messagesOf = async (conversationId: string) =>
  (
    await db.query<MessageRow>(
      `SELECT id, author_kind, author_user_id, task_run_id, delivered_to_task_run_id,
         body, kind, quote_text,
         to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
       FROM app.conversation_messages
       WHERE conversation_id = $1
       ORDER BY created_at, id`,
      [conversationId],
    )
  ).rows;

const conversationOf = async (taskId: string) =>
  (
    await db.query<{ conversation_id: string | null }>(
      `SELECT conversation_id FROM app.tasks WHERE id = $1`,
      [taskId],
    )
  ).rows[0]?.conversation_id ?? null;

describe("task_messages_into_conversations migration", () => {
  test("moves each steered visit's task_messages into its conversation, in order, and drops the table", async () => {
    await db.query(
      `INSERT INTO app.projects (id, name, slug, git_url, created_by_user_id, org_id)
       VALUES ($1, 'Migration', 'migration', 'https://example.com/repo.git', $2, $3)`,
      [projectId, ada, createUuidV7()],
    );
    await db.query(
      `INSERT INTO app.work_items (id, project_id, platform, platform_key, title)
       VALUES ($1, $2, 'scarn', 'SCARN-1', 'Fix it')`,
      [workItemId, projectId],
    );

    const existingConversation = createUuidV7();
    await db.query(
      `INSERT INTO app.conversations (id, project_id, work_item_id, status, created_at, updated_at)
       VALUES ($1, $2, $3, 'idle', $4, $4)`,
      [existingConversation, projectId, workItemId, at(1)],
    );
    const handedOver = await insertTask(existingConversation);
    const handedOverFirstRun = await insertRun(handedOver, 1, 1, 2);
    await insertRun(handedOver, 1, 2, 3);
    await insertRun(handedOver, 2, 1, 6);
    const agentMessage = createUuidV7();
    await db.query(
      `INSERT INTO app.conversation_messages (id, conversation_id, author_kind, task_run_id, body, created_at)
       VALUES ($1, $2, 'agent', $3, 'Which export?', $4)`,
      [agentMessage, existingConversation, handedOverFirstRun, at(4)],
    );
    const laterSteer = await insertTaskMessage(
      handedOver,
      grace,
      "And the CSV one.",
      null,
      1,
    );
    const firstSteer = await insertTaskMessage(
      handedOver,
      ada,
      "Look at the lock.",
      "the lock times out",
      0,
    );

    const neverHandedOver = await insertTask(null);
    const neverHandedOverFirstRun = await insertRun(neverHandedOver, 1, 1, 5);
    const onlySteer = await insertTaskMessage(
      neverHandedOver,
      ada,
      "Use the v2 API.",
      null,
      4,
    );

    const notYetRun = await insertTask(null);
    const pendingSteer = await insertTaskMessage(
      notYetRun,
      grace,
      "Start over.",
      null,
      7,
    );

    const unsteered = await insertTask(null);

    await applyTarget();

    expect(await messagesOf(existingConversation)).toEqual([
      {
        id: firstSteer,
        author_kind: "person",
        author_user_id: ada,
        task_run_id: null,
        delivered_to_task_run_id: handedOverFirstRun,
        body: "Look at the lock.",
        kind: "steer",
        quote_text: "the lock times out",
        created_at: at(0),
      },
      {
        id: laterSteer,
        author_kind: "person",
        author_user_id: grace,
        task_run_id: null,
        delivered_to_task_run_id: handedOverFirstRun,
        body: "And the CSV one.",
        kind: "steer",
        quote_text: null,
        created_at: at(1),
      },
      {
        id: agentMessage,
        author_kind: "agent",
        author_user_id: null,
        task_run_id: handedOverFirstRun,
        delivered_to_task_run_id: null,
        body: "Which export?",
        kind: "reply",
        quote_text: null,
        created_at: at(4),
      },
    ]);
    expect(await conversationOf(handedOver)).toBe(existingConversation);

    const opened = await conversationOf(neverHandedOver);
    expect(opened).not.toBeNull();
    const openedRow = (
      await db.query<{
        project_id: string;
        work_item_id: string | null;
        status: string;
      }>(
        `SELECT project_id, work_item_id, status FROM app.conversations WHERE id = $1`,
        [opened],
      )
    ).rows[0];
    expect(openedRow).toEqual({
      project_id: projectId,
      work_item_id: workItemId,
      status: "idle",
    });
    expect(await messagesOf(opened ?? "")).toEqual([
      {
        id: onlySteer,
        author_kind: "person",
        author_user_id: ada,
        task_run_id: null,
        delivered_to_task_run_id: neverHandedOverFirstRun,
        body: "Use the v2 API.",
        kind: "steer",
        quote_text: null,
        created_at: at(4),
      },
    ]);

    const pendingConversation = await conversationOf(notYetRun);
    expect(pendingConversation).not.toBeNull();
    expect(pendingConversation).not.toBe(opened);
    expect(await messagesOf(pendingConversation ?? "")).toMatchObject([
      { id: pendingSteer, kind: "steer", delivered_to_task_run_id: null },
    ]);

    expect(await conversationOf(unsteered)).toBeNull();
    expect(
      (
        await db.query<{ table: string | null }>(
          `SELECT to_regclass('app.task_messages')::text AS table`,
        )
      ).rows[0]?.table,
    ).toBeNull();
  });
});
