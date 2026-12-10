import { describe, expect, test } from "bun:test";
import {
  ProjectIntegrationEntity,
  SlackProjectIntegration,
  isIssueTrackerIntegration,
  isSlackIntegration,
  isUserCredentialIntegration,
  type SlackIntegrationSettings,
} from "@/integrations/project-integration/domain/project-integration-entity";
import { createUuidV7, parseUuidV7 } from "@/common/contracts/uuid-v7";
import { CoreValidationError } from "@/lib/errors";

const projectId = parseUuidV7("0196917c-532c-75aa-b7d5-0a84b71a1f02");
const installationRef = "0196917c-532c-75aa-b7d5-0a84b71a1f99";
const updatedAt = new Date("2026-12-01T12:00:00Z");

const slack = (
  channels = [
    { channelId: "C0EXAMPLE1", name: "eng-help" },
    { channelId: "C0EXAMPLE2", name: "support" },
  ],
) =>
  SlackProjectIntegration.create({
    projectId,
    installationRef,
    scope: { teamId: "T0EXAMPLE1", channels },
  });

const errorCode = (fn: () => unknown): string | null => {
  try {
    fn();
  } catch (caught: unknown) {
    if (caught instanceof CoreValidationError) return caught.code;
    throw caught;
  }
  return null;
};

describe("SlackProjectIntegration", () => {
  test("is a chat integration, not an issue tracker", () => {
    const integration = slack();
    expect(integration.kind).toBe("slack");
    expect(integration.category).toBe("chat");
    expect(isSlackIntegration(integration)).toBe(true);
    expect(isIssueTrackerIntegration(integration)).toBe(false);
    expect(isUserCredentialIntegration(integration)).toBe(false);
  });

  test("a new integration is active with read-only git and every other field from the project", () => {
    const integration = slack();
    expect(integration.status).toBe("active");
    expect(integration.lastError).toBeNull();
    expect(integration.installationRef).toBe(installationRef);
    expect(integration.settings).toEqual({
      git: { baseBranch: null, gitCredentials: "none" },
    });
  });

  test("create through the companion dispatches on kind", () => {
    const integration = ProjectIntegrationEntity.create({
      kind: "slack",
      projectId,
      installationRef,
      scope: { teamId: "T0EXAMPLE1", channels: [] },
    });
    expect(integration.kind).toBe("slack");
  });

  test("create trims ids and requires a team and an installation", () => {
    const integration = slack([{ channelId: " C0EXAMPLE1 ", name: " eng " }]);
    expect(integration.scope.channels).toEqual([
      { channelId: "C0EXAMPLE1", name: "eng" },
    ]);
    expect(
      errorCode(() =>
        SlackProjectIntegration.create({
          projectId,
          installationRef,
          scope: { teamId: " ", channels: [] },
        }),
      ),
    ).toBe("PROJECT_INTEGRATION_SLACK_TEAM_REQUIRED");
    expect(
      errorCode(() =>
        SlackProjectIntegration.create({
          projectId,
          installationRef: " ",
          scope: { teamId: "T0EXAMPLE1", channels: [] },
        }),
      ),
    ).toBe("PROJECT_INTEGRATION_INSTALLATION_REQUIRED");
  });

  test("withChannels replaces the channels and keeps the team and settings", () => {
    const integration = slack();
    const next = integration.withChannels([
      { channelId: "C0EXAMPLE3", name: "ops" },
    ]);
    expect(next).toBeInstanceOf(SlackProjectIntegration);
    expect(next.id).toBe(integration.id);
    expect(next.scope).toEqual({
      teamId: "T0EXAMPLE1",
      channels: [{ channelId: "C0EXAMPLE3", name: "ops" }],
    });
    expect(next.settings).toEqual(integration.settings);
    expect(integration.scope.channels).toHaveLength(2);
  });

  test("withChannels allows no channels and rejects duplicates and blank ids", () => {
    expect(slack().withChannels([]).scope.channels).toEqual([]);
    expect(
      errorCode(() =>
        slack().withChannels([
          { channelId: "C0EXAMPLE1", name: "a" },
          { channelId: "C0EXAMPLE1", name: "b" },
        ]),
      ),
    ).toBe("PROJECT_INTEGRATION_SLACK_CHANNEL_DUPLICATE");
    expect(
      errorCode(() => slack().withChannels([{ channelId: " ", name: "a" }])),
    ).toBe("PROJECT_INTEGRATION_SLACK_CHANNEL_INVALID");
  });

  test("withSettings replaces the override and stamps updatedAt", () => {
    const integration = slack();
    const settings: SlackIntegrationSettings = {
      instructions: "Answer billing questions.",
      git: { gitCredentials: "auto" },
      timeoutSeconds: 600,
    };
    const next = integration.withSettings(settings, updatedAt);
    expect(next.settings).toEqual(settings);
    expect(next.updatedAt).toEqual(updatedAt);
    expect(next.scope).toEqual(integration.scope);
    expect(integration.settings).toEqual({
      git: { baseBranch: null, gitCredentials: "none" },
    });

    settings.timeoutSeconds = 1;
    expect(next.settings.timeoutSeconds).toBe(600);
  });

  test("withSettings to an empty override uses the project default for every field", () => {
    expect(slack().withSettings({}, updatedAt).settings).toEqual({});
  });

  test("round-trips through the flat row", () => {
    const integration = slack().withSettings(
      { environment: { name: "staging" } },
      updatedAt,
    );
    const row = integration.toJSON();
    expect(row).toMatchObject({
      kind: "slack",
      installationId: null,
      slackInstallationId: installationRef,
      lastSyncedAt: null,
      firstSyncHorizonDays: null,
      settingsJson: { environment: { name: "staging" } },
    });

    const restored = ProjectIntegrationEntity.rehydrate(row);
    if (!isSlackIntegration(restored)) throw new Error("expected slack");
    expect(restored.toJSON()).toEqual(row);
  });

  test("rehydrate rejects a Slack row without its installation or settings", () => {
    const row = slack().toJSON();
    expect(
      errorCode(() =>
        ProjectIntegrationEntity.rehydrate({
          ...row,
          slackInstallationId: null,
        }),
      ),
    ).toBe("PROJECT_INTEGRATION_ROW_INVALID");
    expect(
      errorCode(() =>
        ProjectIntegrationEntity.rehydrate({ ...row, settingsJson: null }),
      ),
    ).toBe("PROJECT_INTEGRATION_ROW_INVALID");
    expect(
      errorCode(() =>
        ProjectIntegrationEntity.rehydrate({ ...row, installationId: "123" }),
      ),
    ).toBe("PROJECT_INTEGRATION_ROW_INVALID");
  });

  test("rehydrate rejects Slack columns on an issue-tracker row", () => {
    const jiraRow = {
      id: createUuidV7(),
      projectId,
      kind: "jira" as const,
      installationId: null,
      externalScopeJson: {
        baseUrl: "https://acme.atlassian.net",
        projectKeys: ["ACME"],
      },
      status: "active" as const,
      lastSyncedAt: null,
      lastError: null,
      firstSyncHorizonDays: null,
    };
    expect(
      errorCode(() =>
        ProjectIntegrationEntity.rehydrate({
          ...jiraRow,
          slackInstallationId: installationRef,
        }),
      ),
    ).toBe("PROJECT_INTEGRATION_ROW_INVALID");
    expect(
      errorCode(() =>
        ProjectIntegrationEntity.rehydrate({ ...jiraRow, settingsJson: {} }),
      ),
    ).toBe("PROJECT_INTEGRATION_ROW_INVALID");
    expect(ProjectIntegrationEntity.rehydrate(jiraRow).kind).toBe("jira");
  });
});
