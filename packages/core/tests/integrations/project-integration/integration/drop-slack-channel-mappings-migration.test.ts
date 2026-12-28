/**
 * The `drop_slack_channel_mappings` migration (Phase 4 of
 * `docs/plans/slack-mentions-as-integration-events.md`) drops
 * `slack_channels` and rewrites each Slack integration's scope to
 * `{ teamId }`. Applies the core migrations before it to a scratch
 * database, seeds a Slack integration with channels, then applies it, the
 * way `drizzle-kit migrate` would.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import pg from "pg";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  findMigrationStatement,
  migrationStatements,
} from "tests/lib/db/core-migrations";

const target = findMigrationStatement('DROP TABLE "app"."slack_channels"');

const databaseName = `drop_slack_channels_migration_${crypto.randomUUID().replaceAll("-", "")}`;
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

describe("drop_slack_channel_mappings migration", () => {
  test("drops slack_channels and rewrites Slack scopes to the team only", async () => {
    const projectId = createUuidV7();
    const installationId = createUuidV7();
    const slackIntegrationId = createUuidV7();
    const jiraIntegrationId = createUuidV7();
    const jiraScope = { baseUrl: "https://acme.atlassian.net", projectKeys: ["ACME"] };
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
         external_scope_json, schema_version)
       VALUES ($1, $2, 'slack', $3, $4, 1), ($5, $2, 'jira', NULL, $6, 1)`,
      [
        slackIntegrationId,
        projectId,
        installationId,
        JSON.stringify({
          teamId: "T0EXAMPLE",
          channels: [{ channelId: "C0GENERAL", name: "general" }],
        }),
        jiraIntegrationId,
        JSON.stringify(jiraScope),
      ],
    );
    await db.query(
      `INSERT INTO app.slack_channels (slack_integration_id, team_id, channel_id)
       VALUES ($1, 'T0EXAMPLE', 'C0GENERAL')`,
      [slackIntegrationId],
    );

    await applyAll(target.statements.slice(target.index));

    const scopes = new Map(
      (
        await db.query<{ id: string; external_scope_json: unknown }>(
          `SELECT id, external_scope_json FROM app.project_integrations`,
        )
      ).rows.map((row) => [row.id, row.external_scope_json]),
    );
    expect(scopes.get(slackIntegrationId)).toEqual({ teamId: "T0EXAMPLE" });
    expect(scopes.get(jiraIntegrationId)).toEqual(jiraScope);
    expect(
      (
        await db.query<{ table: string | null }>(
          `SELECT to_regclass('app.slack_channels')::text AS table`,
        )
      ).rows,
    ).toEqual([{ table: null }]);
  });
});
