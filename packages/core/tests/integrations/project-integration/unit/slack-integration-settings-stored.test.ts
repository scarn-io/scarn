import { describe, expect } from "bun:test";
import { chatConfigLayerInputSchema } from "@/conversations/chat-config/domain/chat-config";
import { CURRENT_PROJECT_INTEGRATION_SCHEMA_VERSION } from "@/integrations/project-integration/contracts/project-integration-scope-stored";
import { readStoredSlackIntegrationSettings } from "@/integrations/project-integration/contracts/slack-integration-settings-stored";
import { newSlackIntegrationSettings } from "@/integrations/project-integration/domain/project-integration-entity";
import { concurrentTest } from "tests/utils";
import v1SettingsFixture from "../fixtures/v1-slack-settings.json";
import v1NewSettingsFixture from "../fixtures/v1-slack-settings-new.json";

describe("Slack integration stored settings read", () => {
  concurrentTest.each([
    ["v1-slack-settings", v1SettingsFixture],
    ["v1-slack-settings-new", v1NewSettingsFixture],
  ])("reads the %s fixture as stored", (_name, fixture) => {
    const read = readStoredSlackIntegrationSettings(
      fixture.schemaVersion,
      fixture,
    );
    if (!read.success) throw new Error(read.reason);
    expect<object>(read.value).toEqual(fixture.settingsJson);
  });

  concurrentTest.each([
    ["v1-slack-settings", v1SettingsFixture],
    ["v1-slack-settings-new", v1NewSettingsFixture],
  ])("the %s fixture is valid input today", (_name, fixture) => {
    expect(
      chatConfigLayerInputSchema.safeParse(fixture.settingsJson).success,
    ).toBe(true);
  });

  concurrentTest("a new integration's settings match the fixture", () => {
    expect<object>(newSlackIntegrationSettings()).toEqual(
      v1NewSettingsFixture.settingsJson,
    );
  });

  concurrentTest(
    "an empty object reads as every field from the project",
    () => {
      expect(
        readStoredSlackIntegrationSettings(1, { settingsJson: {} }),
      ).toEqual({ success: true, value: {} });
    },
  );

  concurrentTest("an unknown gitCredentials reads as inherited", () => {
    const read = readStoredSlackIntegrationSettings(1, {
      settingsJson: { git: { baseBranch: null, gitCredentials: "push-all" } },
    });
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual({ git: { baseBranch: null } });
  });

  concurrentTest("does not reapply write rules", () => {
    const read = readStoredSlackIntegrationSettings(1, {
      settingsJson: {
        concurrency: { limit: { max: 0, waiting: 0 }, group: null },
        timeoutSeconds: -1,
      },
    });
    expect(read.success).toBe(true);
  });

  concurrentTest("a null or malformed column is unreadable", () => {
    expect(
      readStoredSlackIntegrationSettings(1, { settingsJson: null }).success,
    ).toBe(false);
    expect(
      readStoredSlackIntegrationSettings(1, {
        settingsJson: { timeoutSeconds: "soon" },
      }).success,
    ).toBe(false);
  });

  concurrentTest("an unknown schema version is unreadable", () => {
    expect(
      readStoredSlackIntegrationSettings(
        CURRENT_PROJECT_INTEGRATION_SCHEMA_VERSION + 1,
        v1SettingsFixture,
      ).success,
    ).toBe(false);
  });
});
