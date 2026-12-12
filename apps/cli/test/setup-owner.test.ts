import { describe, expect, test } from "bun:test";
import { formatAutomationList } from "../src/commands/automations";
import { formatSetupOwner } from "../src/lib/setup-owner";
import type { AutomationListItem } from "@scarn/sdk/definitions/automations";

describe("formatSetupOwner", () => {
  test("names git, a library setup or a custom one", () => {
    expect(formatSetupOwner(null)).toBe("git");
    expect(formatSetupOwner({ key: "jira-import", kind: "library" })).toBe(
      "setup:jira-import",
    );
    expect(formatSetupOwner({ key: "bugs", kind: "custom" })).toBe(
      "setup:bugs (custom)",
    );
  });

  test("automations list shows a setup's automation as the setup's", () => {
    const item = {
      key: "jira-import",
      title: "jira-import",
      scope: "project",
      enabled: true,
      latestVersion: null,
      schedules: [],
      setup: {
        id: "s",
        key: "jira-import",
        kind: "library",
        state: "active",
        upgradeAvailable: false,
      },
    } as unknown as AutomationListItem;

    expect(formatAutomationList([item])).toBe(
      [
        "Automations (1)",
        "  jira-import  enabled  unpublished  setup:jira-import",
      ].join("\n"),
    );
  });
});
