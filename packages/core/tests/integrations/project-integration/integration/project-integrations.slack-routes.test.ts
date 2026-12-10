/**
 * A Slack integration on the project integration routes: listed with its
 * channels and settings (never a token) and refused by the sync route.
 * There is no create route for Slack, so the integration is saved through
 * the repo.
 */
import { describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { SlackProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import { DrizzleProjectIntegrationRepo } from "@/integrations/project-integration/infra/drizzle-project-integration-repo";
import { seedSlackInstallation } from "tests/integrations/support/slack-installation-fixture";
import { unwrapAsync } from "tests/utils";
import {
  createSecretsTestClient,
  createSecretsTestUser,
} from "tests/secrets/secret/integration/secret-test-support";

describe("project integration routes — Slack", () => {
  const setUp = async () => {
    const apiClient = createSecretsTestClient();
    const owner = await createSecretsTestUser();
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Slack Routes Project",
          description: "Project for Slack integration route tests",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: owner.authHeaders },
      ),
    );
    const teamId = `T${crypto.randomUUID()}`;
    const slack = await new DrizzleProjectIntegrationRepo().create(
      SlackProjectIntegration.create({
        projectId: parseUuidV7(project.id),
        installationRef: await seedSlackInstallation(teamId),
        scope: { teamId, channels: [{ channelId: "C1", name: "eng-help" }] },
      }),
    );
    const integrations = apiClient.api.projects({
      projectId: project.id,
    }).integrations;
    return { integrations, owner, slack, teamId };
  };

  test.concurrent(
    "lists a Slack integration with its channels, settings and setup state",
    async () => {
      const { integrations, owner, slack, teamId } = await setUp();

      const listed = await unwrapAsync(
        integrations.get({ headers: owner.authHeaders }),
      );

      expect(listed).toEqual([
        {
          id: slack.id,
          projectId: slack.projectId,
          kind: "slack",
          category: "chat",
          status: "active",
          lastError: null,
          createdAt: expect.any(String) as string,
          updatedAt: expect.any(String) as string,
          teamId,
          teamName: "Test Workspace",
          channels: [
            {
              channelId: "C1",
              name: "eng-help",
              isMember: null,
              isPrivate: null,
              isArchived: null,
            },
          ],
          settings: { git: { baseBranch: null, gitCredentials: "none" } },
          setup: {
            installed: true,
            channelsChosen: true,
            botInChannels: null,
            firstMentionAccepted: false,
          },
        },
      ]);
    },
  );

  test.concurrent(
    "the sync route refuses a Slack integration with PROJECT_INTEGRATION_NOT_SYNCABLE",
    async () => {
      const { integrations, owner, slack } = await setUp();

      const { error } = await integrations({
        integrationId: slack.id,
      }).sync.post(undefined, { headers: owner.authHeaders });

      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "PROJECT_INTEGRATION_NOT_SYNCABLE",
      });
    },
  );
});
