/**
 * The `pipeline_runs_without_work_items` migration wipes pipeline data
 * (decision 15 of the pipelines-without-work-items plan): runs, step and
 * scheduled Tasks, graphs, step definitions and automations go; work items,
 * comments and chats stay. Applies the core migrations before it to a
 * scratch database, seeds rows, then applies it, the way `drizzle-kit
 * migrate` would.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import pg from "pg";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  findMigrationStatement,
  migrationStatements,
} from "tests/lib/db/core-migrations";

const target = findMigrationStatement('CREATE TEMP TABLE "wiped_tasks"');

const databaseName = `pipeline_wipe_migration_${crypto.randomUUID().replaceAll("-", "")}`;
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
const workItemId = createUuidV7();
const userId = createUuidV7();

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
  conversationId?: string;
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
      task.conversationId ?? null,
    ],
  );
  return id;
};

const insertTaskRun = async (taskId: string) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.task_runs (id, task_id, project_id, work_item_id, status, turn, attempt)
     VALUES ($1, $2, $3, $4, 'succeeded', 1, 1)`,
    [id, taskId, projectId, workItemId],
  );
  return id;
};

const insertComment = async (comment: {
  body: string;
  authoredByTaskId?: string;
}) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.work_item_comments (id, project_id, work_item_id, author_user_id,
       author_kind, authored_by_task_id, body)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      projectId,
      workItemId,
      comment.authoredByTaskId ? null : userId,
      comment.authoredByTaskId ? "agent" : "user",
      comment.authoredByTaskId ?? null,
      comment.body,
    ],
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

const taskRow = async (id: string) =>
  (
    await db.query<{ previous_task_id: string | null }>(
      `SELECT previous_task_id FROM app.tasks WHERE id = $1`,
      [id],
    )
  ).rows[0];

describe("pipeline_runs_without_work_items migration", () => {
  test("wipes pipeline data and keeps work items, comments and chats", async () => {
    await db.query(
      `INSERT INTO app.projects (id, name, slug, git_url, created_by_user_id, org_id)
       VALUES ($1, 'Migration', 'migration', 'https://example.com/repo.git', $2, $3)`,
      [projectId, userId, createUuidV7()],
    );
    await db.query(
      `INSERT INTO app.work_items (id, project_id, platform, platform_key, title)
       VALUES ($1, $2, 'scarn', 'SCARN-1', 'Fix it')`,
      [workItemId, projectId],
    );

    const stepDefinitionId = createUuidV7();
    await db.query(
      `INSERT INTO app.step_definitions (id, project_id, key, name, prompt, version, kind,
         input_schema_json, schema_version, status)
       VALUES ($1, $2, 'summarize', 'Summarize', 'Summarize it.', 1, 'user_defined', '{}', 1, 'active')`,
      [stepDefinitionId, projectId],
    );
    const automationId = createUuidV7();
    const scheduleId = createUuidV7();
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
    await db.query(
      `INSERT INTO app.concurrency_groups (id, project_id, kind, name, per, max, waiting)
       VALUES ($1, $2, 'schedule', $3, 'project', 1, 0)`,
      [createUuidV7(), projectId, scheduleId],
    );

    const chatConversation = await insertConversation(false);
    const chat = await insertTask({ conversationId: chatConversation });
    const chatFollowUp = await insertTask({
      conversationId: chatConversation,
      previousTaskId: chat,
    });

    const stepConversation = await insertConversation(true);
    const stepTask = await insertTask({
      conversationId: stepConversation,
      workItemId,
      stepDefinitionId,
    });
    const stepTaskRun = await insertTaskRun(stepTask);
    const workItemTask = await insertTask({
      workItemId,
      previousTaskId: stepTask,
    });
    const scheduledTask = await insertTask({
      conversationId: await insertConversation(false),
      stepDefinitionId,
      scheduleId,
    });

    const userComment = await insertComment({ body: "Looks good." });
    const questionComment = await insertComment({
      body: "Which approach should we take?",
      authoredByTaskId: stepTask,
    });

    const pipelineGraphId = createUuidV7();
    const pipelineGraphVersionId = createUuidV7();
    const runId = createUuidV7();
    const visitId = createUuidV7();
    await db.query(
      `INSERT INTO app.pipeline_graphs (id, project_id, key, name)
       VALUES ($1, $2, 'review', 'Review')`,
      [pipelineGraphId, projectId],
    );
    await db.query(
      `INSERT INTO app.pipeline_graph_versions (id, pipeline_graph_id, version, definition_json,
         schema_version, content_hash)
       VALUES ($1, $2, 1, '{}', 1, 'hash')`,
      [pipelineGraphVersionId, pipelineGraphId],
    );
    await db.query(
      `INSERT INTO app.pipeline_graph_version_steps (pipeline_graph_version_id, step_key, step_definition_id)
       VALUES ($1, 'summarize', $2)`,
      [pipelineGraphVersionId, stepDefinitionId],
    );
    await db.query(
      `INSERT INTO app.pipeline_runs (id, project_id, work_item_id, pipeline_graph_id,
         pipeline_graph_version_id, status, started_by_automation_id)
       VALUES ($1, $2, $3, $4, $5, 'waiting', $6)`,
      [
        runId,
        projectId,
        workItemId,
        pipelineGraphId,
        pipelineGraphVersionId,
        automationId,
      ],
    );
    await db.query(
      `INSERT INTO app.node_visits (id, pipeline_run_id, node_id, node_kind, transition, status,
         input_json, task_id, created_at, schema_version)
       VALUES ($1, $2, 'summarize', 'step', '{}', 'waiting', '{}', $3, now(), 1)`,
      [visitId, runId, stepTask],
    );
    await db.query(
      `INSERT INTO app.node_visit_questions (id, pipeline_run_id, visit_id, comment_id, status, created_at)
       VALUES ($1, $2, $3, $4, 'open', now())`,
      [createUuidV7(), runId, visitId, questionComment],
    );
    await db.query(
      `INSERT INTO app.user_notifications (id, project_id, work_item_id, pipeline_execution_id,
         kind, audience, title, body, source, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'blocked', 'assignee', 'Blocked', 'Run is blocked', 'system', now(), now())`,
      [createUuidV7(), projectId, workItemId, runId],
    );

    await applyAll(target.statements.slice(target.index));

    expect(await count("work_items", "id = $1", [workItemId])).toBe(1);
    expect(
      await count("work_item_comments", "id = ANY($1)", [
        [userComment, questionComment],
      ]),
    ).toBe(2);
    expect(
      await count(
        "work_item_comments",
        "id = $1 AND authored_by_task_id IS NULL",
        [questionComment],
      ),
    ).toBe(1);
    expect(await count("tasks", "id = ANY($1)", [[chat, chatFollowUp]])).toBe(
      2,
    );
    expect(await count("conversations", "id = $1", [chatConversation])).toBe(1);
    expect((await taskRow(workItemTask))?.previous_task_id).toBeNull();

    expect(
      await count("tasks", "id = ANY($1)", [[stepTask, scheduledTask]]),
    ).toBe(0);
    expect(await count("conversations", "id = $1", [stepConversation])).toBe(0);
    expect(await count("task_runs", "id = $1", [stepTaskRun])).toBe(0);
    expect(
      await count("storage_sweeps", "task_run_id = $1", [stepTaskRun]),
    ).toBe(1);
    for (const table of [
      "pipeline_runs",
      "node_visits",
      "node_visit_questions",
      "user_notifications",
      "pipeline_graphs",
      "pipeline_graph_versions",
      "pipeline_graph_version_steps",
      "step_definitions",
      "automations",
      "automation_schedules",
      "concurrency_groups",
    ]) {
      expect({ table, rows: await count(table) }).toEqual({ table, rows: 0 });
    }
  });
});
