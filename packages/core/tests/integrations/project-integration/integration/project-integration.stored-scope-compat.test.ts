/**
 * Stored `project_integrations` rows stay readable as the scope contracts
 * evolve. Rows are written directly, bypassing the entity, to stand in for
 * integrations created by older code. See `docs/persistence/json-columns.md`.
 */
import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { Logger } from "@scarn/observability/logging";
import { getDb } from "@/lib/db";
import { projectIntegrations, projects } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { DrizzleProjectIntegrationRepo } from "@/integrations/project-integration/infra/drizzle-project-integration-repo";
import { concurrentTest } from "tests/utils";
import { seedSlackInstallation } from "tests/integrations/support/slack-installation-fixture";
import v1GitHubFixture from "../fixtures/v1-github.json";
import v1BitbucketFixture from "../fixtures/v1-bitbucket.json";
import v1JiraFixture from "../fixtures/v1-jira.json";
import v1SlackFixture from "../fixtures/v1-slack.json";
import v1SlackSettingsFixture from "../fixtures/v1-slack-settings.json";

type StoredRow = {
  schemaVersion: number;
  kind: "github_app" | "github_token" | "bitbucket" | "jira" | "slack";
  installationId: string | null;
  externalScopeJson: unknown;
  settingsJson?: unknown;
};

const recordingLogger = () => {
  const errors: unknown[][] = [];
  const logger = {
    error: (...args: unknown[]) => errors.push(args),
  } as unknown as Logger;
  return { logger, errors };
};

const seedProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "project-integration stored scope compat",
      slug: `project-integration-stored-scope-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

const insertRow = async (
  projectId: UuidV7,
  row: StoredRow,
): Promise<UuidV7> => {
  const id = createUuidV7();
  await getDb()
    .insert(projectIntegrations)
    .values({
      id,
      projectId,
      kind: row.kind,
      installationId:
        row.kind === "github_app"
          ? `${row.installationId ?? "install"}-${crypto.randomUUID()}`
          : row.installationId,
      slackInstallationId:
        row.kind === "slack" ? await seedSlackInstallation() : null,
      externalScopeJson: row.externalScopeJson,
      settingsJson: row.settingsJson ?? null,
      schemaVersion: row.schemaVersion,
      status: "active",
    });
  return id;
};

const rejectionOf = async <T>(promise: Promise<T>) => {
  try {
    await promise;
    return null;
  } catch (error: unknown) {
    return error;
  }
};

describe("project integration stored scope compatibility", () => {
  for (const [name, fixture] of [
    ["github", v1GitHubFixture],
    ["bitbucket", v1BitbucketFixture],
    ["jira", v1JiraFixture],
  ] as const) {
    concurrentTest(
      `reads the v1 ${name} fixture through the repo`,
      async () => {
        const projectId = await seedProject();
        try {
          const id = await insertRow(projectId, fixture as StoredRow);
          const integration =
            await new DrizzleProjectIntegrationRepo().findById(id);
          expect<string | undefined>(integration?.kind).toBe(fixture.kind);
          expect(integration?.toJSON().externalScopeJson).toEqual(
            fixture.externalScopeJson,
          );
        } finally {
          await getDb().delete(projects).where(eq(projects.id, projectId));
        }
      },
    );
  }

  concurrentTest(
    "reads the v1 slack fixture and its settings through the repo",
    async () => {
      const projectId = await seedProject();
      try {
        const id = await insertRow(projectId, {
          ...(v1SlackFixture as StoredRow),
          settingsJson: v1SlackSettingsFixture.settingsJson,
        });
        const integration = await new DrizzleProjectIntegrationRepo().findById(
          id,
        );
        expect<string | undefined>(integration?.kind).toBe("slack");
        const row = integration?.toJSON();
        expect(row?.externalScopeJson).toEqual(
          v1SlackFixture.externalScopeJson,
        );
        expect(row?.settingsJson as unknown).toEqual(
          v1SlackSettingsFixture.settingsJson,
        );
      } finally {
        await getDb().delete(projects).where(eq(projects.id, projectId));
      }
    },
  );

  concurrentTest(
    "an unreadable integration is logged with its id and skipped by list reads, and throws on single reads",
    async () => {
      const projectId = await seedProject();
      const { logger, errors } = recordingLogger();
      const repo = new DrizzleProjectIntegrationRepo(logger);
      try {
        const readableId = await insertRow(
          projectId,
          v1JiraFixture as StoredRow,
        );
        const unreadableId = await insertRow(projectId, {
          schemaVersion: 1,
          kind: "jira",
          installationId: null,
          externalScopeJson: v1GitHubFixture.externalScopeJson,
        });

        const byProject = await repo.listByProjectId(projectId);
        expect(byProject.map((integration) => integration.id)).toEqual([
          readableId,
        ]);

        const ids = (await repo.listActive()).map(
          (integration) => integration.id,
        );
        expect(ids).toContain(readableId);
        expect(ids).not.toContain(unreadableId);

        expect(
          errors.some(
            ([fields]) =>
              (fields as { projectIntegrationId?: string })
                .projectIntegrationId === unreadableId,
          ),
        ).toBe(true);

        expect(await rejectionOf(repo.findById(unreadableId))).toMatchObject({
          code: "PROJECT_INTEGRATION_ROW_UNREADABLE",
        });
      } finally {
        await getDb().delete(projects).where(eq(projects.id, projectId));
      }
    },
  );
});
