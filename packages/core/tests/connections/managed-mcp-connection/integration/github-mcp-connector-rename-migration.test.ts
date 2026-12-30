/**
 * The `github_mcp_connector_rename` migration (decision 9 of
 * `docs/plans/github-app-and-mcp-connectors.md`) moves GitHub MCP
 * connections from the `github` preset to `github-mcp` and renames
 * connections named `github` to `github-mcp`, except in a project that
 * already has a `github-mcp` connection. Applies the core migrations before
 * it to a scratch database, seeds rows in the old shape, then applies it.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getTestDatabaseUrl } from "@scarn/local-dev/test-db";
import pg from "pg";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  findMigrationStatement,
  migrationStatements,
} from "tests/lib/db/core-migrations";

const target = findMigrationStatement(
  `UPDATE "app"."managed_mcp_connections" SET "preset" = 'github-mcp'`,
);

const databaseName = `github_mcp_rename_migration_${crypto.randomUUID().replaceAll("-", "")}`;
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

const seedProject = async () => {
  const projectId = createUuidV7();
  await db.query(
    `INSERT INTO app.projects (id, name, slug, git_url, created_by_user_id, org_id)
     VALUES ($1, 'Migration', $2, 'https://example.com/repo.git', $3, $4)`,
    [projectId, `migration-${projectId}`, createUuidV7(), createUuidV7()],
  );
  return projectId;
};

const seedConnection = async (
  projectId: string,
  name: string,
  preset: string | null,
  resource: string,
) => {
  const id = createUuidV7();
  await db.query(
    `INSERT INTO app.managed_mcp_connections (id, project_id, name, label, resource,
       issuer_origin, client_registration, preset, schema_version, state)
     VALUES ($1, $2, $3, 'GitHub', $4, 'https://github.com', 'confidential', $5, 1, 'disconnected')`,
    [id, projectId, name, resource, preset],
  );
  return id;
};

const rowOf = async (id: string) =>
  (
    await db.query<{ name: string; preset: string | null }>(
      `SELECT name, preset FROM app.managed_mcp_connections WHERE id = $1`,
      [id],
    )
  ).rows[0];

describe("github_mcp_connector_rename migration", () => {
  test("rewrites the preset and renames github connections, skipping a project that has github-mcp", async () => {
    const renamedProject = await seedProject();
    const renamed = await seedConnection(
      renamedProject,
      "github",
      "github",
      "https://api.githubcopilot.com/mcp/",
    );
    const customName = await seedConnection(
      renamedProject,
      "work-github",
      "github",
      "https://example.test/github/mcp",
    );
    const conflictProject = await seedProject();
    const conflictLegacy = await seedConnection(
      conflictProject,
      "github",
      "github",
      "https://api.githubcopilot.com/mcp/",
    );
    const conflictCurrent = await seedConnection(
      conflictProject,
      "github-mcp",
      null,
      "https://example.test/other/mcp",
    );
    const unrelated = await seedConnection(
      renamedProject,
      "notion",
      "notion",
      "https://mcp.notion.com/mcp",
    );
    const notices: string[] = [];
    const onNotice = (notice: { message?: string }) => {
      notices.push(notice.message ?? "");
    };
    db.on("notice", onNotice);

    try {
      await applyAll(target.statements);
    } finally {
      db.off("notice", onNotice);
    }

    expect(await rowOf(renamed)).toEqual({
      name: "github-mcp",
      preset: "github-mcp",
    });
    expect(await rowOf(customName)).toEqual({
      name: "work-github",
      preset: "github-mcp",
    });
    expect(await rowOf(conflictLegacy)).toEqual({
      name: "github",
      preset: "github-mcp",
    });
    expect(await rowOf(conflictCurrent)).toEqual({
      name: "github-mcp",
      preset: null,
    });
    expect(await rowOf(unrelated)).toEqual({
      name: "notion",
      preset: "notion",
    });
    expect(notices.filter((notice) => notice.includes(conflictProject))).toHaveLength(1);
    expect(notices.some((notice) => notice.includes(renamedProject))).toBe(
      false,
    );
  });
});
