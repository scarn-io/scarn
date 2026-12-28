/**
 * A project's Slack integration after install (Phase 3 of
 * `docs/plans/slack-integration.md`, ADR 0042): its detail shows the linked
 * workspace, and permissions. No response carries the bot token.
 */
import { afterAll, describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import {
  createSlackHarness,
  type SlackHarness,
} from "./slack-install-test-support";
import { createInstalledSlackProject } from "./slack-integration-test-support";

const harnesses: SlackHarness[] = [];

afterAll(async () => {
  for (const h of harnesses) {
    expect(h.bodies.join("\n")).not.toContain("xoxb-");
    await h.stop();
  }
});

const setUp = async () => {
  const h = createSlackHarness();
  harnesses.push(h);
  return await createInstalledSlackProject(h);
};

describe("Slack integration routes", () => {
  concurrentTest(
    "the detail shows the linked workspace and setup state",
    async () => {
      const { h, detail } = await setUp();

      const shown = await detail();

      expect(shown.integration).toMatchObject({
        kind: "slack",
        teamId: h.slack.teamId,
        setup: { installed: true, firstMentionAccepted: false },
      });
      expect(shown.integration).not.toHaveProperty("channels");
      expect(shown.handlingAutomations).toEqual([]);
    },
  );

  concurrentTest(
    "a reader sees the detail; without integrations:write the install is 403",
    async () => {
      const { h, owner, projectId, detail } = await setUp();
      const reader = await h.user("reader");
      await h.addMember(projectId, owner, reader, "read");
      const writer = await h.user("writer");
      await h.addMember(projectId, owner, writer, "write");

      expect((await detail(reader)).integration.teamId).toBe(h.slack.teamId);
      expect((await h.startInstall(writer, projectId)).response.status).toBe(
        403,
      );
    },
  );
});
