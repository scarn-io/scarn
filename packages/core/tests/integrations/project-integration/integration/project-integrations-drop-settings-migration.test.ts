/**
 * The `project_integrations_drop_settings` migration (decision 16 of
 * `docs/plans/slack-mention-pipelines.md`) drops the Slack chat settings
 * column and adds the inbound event's sender name. Applies the core
 * migrations before it to a scratch database, seeds a Slack integration with
 * settings, then applies it, the way `drizzle-kit migrate` would.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import pg from "pg";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { readStoredProjectIntegrationScope } from "@/integrations/project-integration/contracts/project-integration-scope-stored";
import {
  findMigrationStatement,
  migrationStatements,
} from "tests/lib/db/core-migrations";

const target = findMigrationStatement(
  'ALTER TABLE "app"."project_integrations" DROP COLUMN "settings_json"',
);

const databaseName = `drop_settings_migration_${crypto.randomUUID().replaceAll("-", "")}`;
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

const columnsOf = async (table: string) =>
  (
    await db.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'app' AND table_name = $1`,
      [table],
    )
  ).rows.map((row) => row.column_name);

describe("project_integrations_drop_settings migration", () => {
  test("drops settings_json, adds sender_name, and existing Slack rows still read", async () => {
    const projectId = createUuidV7();
    const installationId = createUuidV7();
    const integrationId = createUuidV7();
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
       VALUES ($1, $2, 'slack', $3, $4, $5, 1)`,
      [
        integrationId,
        projectId,
        installationId,
        JSON.stringify({
          teamId: "T0EXAMPLE",
          channels: [{ channelId: "C0GENERAL", name: "general" }],
        }),
        JSON.stringify({ instructions: "Be brief." }),
      ],
    );
    await db.query(
      `INSERT INTO app.slack_inbound_events (id, event_id, team_id, type, schema_version,
         payload_json, status, received_at)
       VALUES ($1, 'Ev0EXAMPLE', 'T0EXAMPLE', 'app_mention', 1, '{}', 'ignored', now())`,
      [createUuidV7()],
    );

    await applyAll(target.statements);

    expect(await columnsOf("project_integrations")).not.toContain(
      "settings_json",
    );
    expect(await columnsOf("slack_inbound_events")).toContain("sender_name");
    const [integration] = (
      await db.query<{
        kind: string;
        schema_version: number;
        external_scope_json: unknown;
      }>(
        `SELECT kind, schema_version, external_scope_json
         FROM app.project_integrations WHERE id = $1`,
        [integrationId],
      )
    ).rows;
    const scope = readStoredProjectIntegrationScope(
      integration?.schema_version ?? 0,
      {
        kind: integration?.kind ?? "",
        externalScopeJson: integration?.external_scope_json,
      },
    );
    expect(scope.success).toBe(true);
    expect(
      (
        await db.query<{ sender_name: string | null }>(
          `SELECT sender_name FROM app.slack_inbound_events WHERE event_id = 'Ev0EXAMPLE'`,
        )
      ).rows,
    ).toEqual([{ sender_name: null }]);
  });
});
