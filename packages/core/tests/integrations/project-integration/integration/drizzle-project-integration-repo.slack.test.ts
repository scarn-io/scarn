/**
 * `DrizzleProjectIntegrationRepo` with Slack integrations: the workspace
 * scope round-trips, and the database insists on a Slack installation id.
 */
import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { concurrentTest } from "tests/utils";
import { expectPgError } from "tests/lib/db/orchestration-schema-test-support";
import { getDb } from "@/lib/db";
import { projectIntegrations, projects } from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { SlackProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import { DrizzleProjectIntegrationRepo } from "@/integrations/project-integration/infra/drizzle-project-integration-repo";
import { seedSlackInstallation } from "tests/integrations/support/slack-installation-fixture";

const seedProject = async (label: string): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: `slack integration repo test ${label}`,
      slug: `slack-integration-repo-${label}-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

const deleteProject = (projectId: UuidV7): Promise<unknown> =>
  getDb().delete(projects).where(eq(projects.id, projectId));

describe("DrizzleProjectIntegrationRepo — Slack integrations", () => {
  const repo = new DrizzleProjectIntegrationRepo();
  const newTeamId = () => `T${crypto.randomUUID()}`;

  concurrentTest(
    "saves and reads back a Slack integration with its workspace",
    async () => {
      const projectId = await seedProject("slack-round-trip");
      const teamId = newTeamId();
      try {
        const created = await repo.create(
          SlackProjectIntegration.create({
            projectId,
            installationRef: await seedSlackInstallation(teamId),
            scope: { teamId },
          }),
        );
        if (created.kind !== "slack") throw new Error("expected slack");
        const updated = await repo.save(
          created.withLastError("boom", new Date()),
        );

        const loaded = await repo.findById(updated.id);
        expect(loaded).toBeInstanceOf(SlackProjectIntegration);
        expect(loaded?.toJSON()).toMatchObject({
          kind: "slack",
          installationId: null,
          slackInstallationId: created.toJSON().slackInstallationId,
          externalScopeJson: { teamId },
          lastError: "boom",
        });
      } finally {
        await deleteProject(projectId);
      }
    },
  );

  concurrentTest(
    "two projects can link the same workspace",
    async () => {
      const firstProjectId = await seedProject("slack-shared-first");
      const secondProjectId = await seedProject("slack-shared-second");
      const teamId = newTeamId();
      const installationRef = await seedSlackInstallation(teamId);
      try {
        for (const projectId of [firstProjectId, secondProjectId]) {
          await repo.create(
            SlackProjectIntegration.create({
              projectId,
              installationRef,
              scope: { teamId },
            }),
          );
        }
        const linked = await repo.listSlackByInstallation(
          installationRef,
        );
        expect(linked.map((each) => each.projectId).sort()).toEqual(
          [firstProjectId, secondProjectId].sort(),
        );
      } finally {
        await deleteProject(firstProjectId);
        await deleteProject(secondProjectId);
      }
    },
  );

  concurrentTest(
    "the database rejects a Slack row without a Slack installation id",
    async () => {
      const projectId = await seedProject("slack-installation-check");
      try {
        await expectPgError(
          () =>
            getDb()
              .insert(projectIntegrations)
              .values({
                id: createUuidV7(),
                projectId,
                kind: "slack",
                installationId: null,
                externalScopeJson: { teamId: "T1" },
                schemaVersion: 1,
                status: "active",
              }),
          {
            code: "23514",
            constraint: "project_integrations_kind_installation_check",
          },
        );
      } finally {
        await deleteProject(projectId);
      }
    },
  );
});
