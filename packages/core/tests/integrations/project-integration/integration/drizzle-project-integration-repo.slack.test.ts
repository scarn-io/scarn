/**
 * `DrizzleProjectIntegrationRepo` with Slack integrations: settings and
 * channels round-trip, `slack_channels` mirrors the scope so a channel maps
 * to at most one integration (`SLACK_CHANNEL_ALREADY_MAPPED`), and the
 * channels go with the integration.
 */
import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { concurrentTest } from "tests/utils";
import { expectPgError } from "tests/lib/db/orchestration-schema-test-support";
import { getDb } from "@/lib/db";
import { projectIntegrations, projects, slackChannels } from "@/lib/db/schema";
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

  const channelRows = (slackIntegrationId: UuidV7) =>
    getDb()
      .select({
        teamId: slackChannels.teamId,
        channelId: slackChannels.channelId,
      })
      .from(slackChannels)
      .where(eq(slackChannels.slackIntegrationId, slackIntegrationId))
      .orderBy(slackChannels.channelId);

  const rejectionOf = async (run: () => Promise<unknown>) => {
    try {
      await run();
      return null;
    } catch (error: unknown) {
      return error;
    }
  };

  concurrentTest(
    "saves and reads back a Slack integration with its settings and channels",
    async () => {
      const projectId = await seedProject("slack-round-trip");
      const teamId = newTeamId();
      try {
        const created = await repo.create(
          SlackProjectIntegration.create({
            projectId,
            installationRef: await seedSlackInstallation(teamId),
            scope: {
              teamId,
              channels: [{ channelId: "C1", name: "eng-help" }],
            },
          }),
        );
        expect(await channelRows(created.id)).toEqual([
          { teamId, channelId: "C1" },
        ]);
        if (created.kind !== "slack") throw new Error("expected slack");

        const updated = await repo.save(
          created
            .withChannels([
              { channelId: "C2", name: "support" },
              { channelId: "C3", name: "ops" },
            ])
            .withSettings(
              {
                instructions: "Answer billing questions.",
                git: { baseBranch: "main", gitCredentials: "none" },
              },
              new Date(),
            ),
        );

        const loaded = await repo.findById(updated.id);
        expect(loaded).toBeInstanceOf(SlackProjectIntegration);
        expect(loaded?.toJSON()).toMatchObject({
          kind: "slack",
          installationId: null,
          slackInstallationId: created.toJSON().slackInstallationId,
          externalScopeJson: {
            teamId,
            channels: [
              { channelId: "C2", name: "support" },
              { channelId: "C3", name: "ops" },
            ],
          },
          settingsJson: {
            instructions: "Answer billing questions.",
            git: { baseBranch: "main", gitCredentials: "none" },
          },
        });
        expect(await channelRows(created.id)).toEqual([
          { teamId, channelId: "C2" },
          { teamId, channelId: "C3" },
        ]);
      } finally {
        await deleteProject(projectId);
      }
    },
  );

  concurrentTest(
    "a channel already mapped to another integration fails with SLACK_CHANNEL_ALREADY_MAPPED",
    async () => {
      const firstProjectId = await seedProject("slack-mapped-first");
      const secondProjectId = await seedProject("slack-mapped-second");
      const teamId = newTeamId();
      const installationRef = await seedSlackInstallation(teamId);
      try {
        await repo.create(
          SlackProjectIntegration.create({
            projectId: firstProjectId,
            installationRef,
            scope: { teamId, channels: [{ channelId: "C1", name: "a" }] },
          }),
        );

        const onCreate = SlackProjectIntegration.create({
          projectId: secondProjectId,
          installationRef,
          scope: { teamId, channels: [{ channelId: "C1", name: "a" }] },
        });
        expect(await rejectionOf(() => repo.create(onCreate))).toMatchObject({
          code: "SLACK_CHANNEL_ALREADY_MAPPED",
          status: 409,
        });
        expect(await repo.findById(onCreate.id)).toBeNull();

        const second = await repo.create(
          SlackProjectIntegration.create({
            projectId: secondProjectId,
            installationRef,
            scope: { teamId, channels: [{ channelId: "C2", name: "b" }] },
          }),
        );
        if (second.kind !== "slack") throw new Error("expected slack");
        expect(
          await rejectionOf(() =>
            repo.save(second.withChannels([{ channelId: "C1", name: "a" }])),
          ),
        ).toMatchObject({ code: "SLACK_CHANNEL_ALREADY_MAPPED" });
        expect(await channelRows(second.id)).toEqual([
          { teamId, channelId: "C2" },
        ]);
      } finally {
        await deleteProject(firstProjectId);
        await deleteProject(secondProjectId);
      }
    },
  );

  concurrentTest(
    "deleting a Slack integration removes its channels",
    async () => {
      const projectId = await seedProject("slack-delete");
      try {
        const teamId = newTeamId();
        const created = await repo.create(
          SlackProjectIntegration.create({
            projectId,
            installationRef: await seedSlackInstallation(teamId),
            scope: {
              teamId,
              channels: [{ channelId: "C1", name: "a" }],
            },
          }),
        );
        expect(await repo.delete(created.id, projectId)).toBe(1);
        expect(await channelRows(created.id)).toEqual([]);
      } finally {
        await deleteProject(projectId);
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
                externalScopeJson: { teamId: "T1", channels: [] },
                settingsJson: {},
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
