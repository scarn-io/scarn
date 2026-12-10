/**
 * A project's Slack integration after install (Phase 3 of
 * `docs/plans/slack-integration.md`): the channel picker, choosing and
 * joining channels (one project per channel, decision 9) and permissions.
 * No response carries the bot token.
 */
import { afterAll, describe, expect } from "bun:test";
import { concurrentTest, unwrapAsync } from "tests/utils";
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
    "the picker lists public channels and private ones the bot is in, not archived",
    async () => {
      const { h, owner, projectId } = await setUp();

      const listed = h.record(
        await unwrapAsync(
          h.apiClient.api
            .projects({ projectId })
            .integrations.slack.channels.get({ headers: owner.authHeaders }),
        ),
      );

      expect(listed.teamId).toBe(h.slack.teamId);
      expect(listed.channels).toEqual([
        {
          channelId: "C0HELP",
          name: "eng-help",
          isMember: true,
          isPrivate: false,
          isArchived: false,
          mappedElsewhere: false,
        },
        {
          channelId: "C0GENERAL",
          name: "general",
          isMember: false,
          isPrivate: false,
          isArchived: false,
          mappedElsewhere: false,
        },
        {
          channelId: "C0SECRET",
          name: "secret",
          isMember: true,
          isPrivate: true,
          isArchived: false,
          mappedElsewhere: false,
        },
      ]);
      expect(h.slack.callsTo("conversations.list").length).toBeGreaterThan(1);
    },
  );

  concurrentTest(
    "choosing channels checks membership, joins on request and reports a failed join with Slack's reason",
    async () => {
      const { h, owner, projectId, integrationId, patchAs, detail } =
        await setUp();

      const saved = await unwrapAsync(
        patchAs(owner, {
          channels: [
            { channelId: "C0GENERAL", join: true },
            { channelId: "C0HELP" },
            { channelId: "C0SECRET", join: true },
          ],
        }),
      );

      expect(saved.joins).toEqual([
        { channelId: "C0GENERAL", joined: true, reason: null },
        {
          channelId: "C0SECRET",
          joined: false,
          reason: "method_not_supported_for_channel_type",
        },
      ]);
      expect(saved.integration.channels).toEqual([
        {
          channelId: "C0GENERAL",
          name: "general",
          isMember: true,
          isPrivate: false,
          isArchived: false,
        },
        {
          channelId: "C0HELP",
          name: "eng-help",
          isMember: true,
          isPrivate: false,
          isArchived: false,
        },
        {
          channelId: "C0SECRET",
          name: "secret",
          isMember: true,
          isPrivate: true,
          isArchived: false,
        },
      ]);
      expect(saved.integration.setup).toEqual({
        installed: true,
        channelsChosen: true,
        botInChannels: true,
        firstMentionAccepted: false,
      });

      await unwrapAsync(
        patchAs(owner, { channels: [{ channelId: "C0GENERAL" }] }),
      );
      await unwrapAsync(patchAs(owner, { settings: {} }));
      expect(h.analytics.callsFor("slack_channels_updated")).toEqual([
        {
          distinctId: owner.userId,
          event: "slack_channels_updated",
          properties: {
            project_id: projectId,
            integration_id: integrationId,
            channel_count: 3,
            added: 3,
            removed: 0,
            joins_requested: 2,
            joins_failed: 1,
          },
        },
        {
          distinctId: owner.userId,
          event: "slack_channels_updated",
          properties: {
            project_id: projectId,
            integration_id: integrationId,
            channel_count: 1,
            added: 0,
            removed: 2,
            joins_requested: 0,
            joins_failed: 0,
          },
        },
      ]);
      const general = h.slack.channel("C0GENERAL");
      if (!general) throw new Error("C0GENERAL missing");
      general.members = [];
      general.name = "general-renamed";
      const live = await detail();
      expect(live.integration.channels).toEqual([
        {
          channelId: "C0GENERAL",
          name: "general-renamed",
          isMember: false,
          isPrivate: false,
          isArchived: false,
        },
      ]);
      expect(live.integration.setup.botInChannels).toBe(false);

      const missing = await patchAs(owner, {
        channels: [{ channelId: "C0NOPE" }],
      });
      expect(missing.error?.status).toBe(422);
      expect(missing.error?.value).toMatchObject({
        code: "SLACK_CHANNEL_NOT_FOUND",
      });
    },
  );

  concurrentTest(
    "a channel mapped twice fails, naming the other project only to its members",
    async () => {
      const { h, owner, patchAs } = await setUp();
      await unwrapAsync(
        patchAs(owner, { channels: [{ channelId: "C0HELP" }] }),
      );
      const projectName = (
        await unwrapAsync(
          h.apiClient.api.projects.get({ headers: owner.authHeaders }),
        )
      )[0];

      const secondProject = await h.project(owner, "Second");
      await h.install(owner, secondProject);
      const secondIntegration = await h.slackIntegrationId(
        owner,
        secondProject,
      );

      const asMember = await patchAs(
        owner,
        { channels: [{ channelId: "C0HELP" }] },
        secondProject,
        secondIntegration,
      );
      expect(asMember.error?.status).toBe(409);
      expect(asMember.error?.value).toMatchObject({
        code: "SLACK_CHANNEL_ALREADY_MAPPED",
        meta: {
          channelId: "C0HELP",
          project: { name: expect.any(String) as string },
        },
      });
      expect(projectName).toBeDefined();

      const outsider = await h.user("outsider");
      const outsiderProject = await h.project(outsider, "Outsider");
      await h.install(outsider, outsiderProject);
      const outsiderIntegration = await h.slackIntegrationId(
        outsider,
        outsiderProject,
      );
      const asOutsider = await patchAs(
        outsider,
        { channels: [{ channelId: "C0HELP" }] },
        outsiderProject,
        outsiderIntegration,
      );
      expect(asOutsider.error?.status).toBe(409);
      expect(asOutsider.error?.value).toMatchObject({
        code: "SLACK_CHANNEL_ALREADY_MAPPED",
        meta: { channelId: "C0HELP", project: null },
      });
      expect(JSON.stringify(asOutsider.error?.value)).not.toContain(
        "Slack project",
      );

      const picker = h.record(
        await unwrapAsync(
          h.apiClient.api
            .projects({ projectId: outsiderProject })
            .integrations.slack.channels.get({
              headers: outsider.authHeaders,
            }),
        ),
      );
      expect(
        picker.channels.find((channel) => channel.channelId === "C0HELP")
          ?.mappedElsewhere,
      ).toBe(true);
    },
  );

  concurrentTest("without integrations:write every write is 403", async () => {
    const { h, owner, projectId, patchAs } = await setUp();
    const writer = await h.user("writer");
    await h.addMember(projectId, owner, writer, "write");

    expect(
      (await patchAs(writer, { channels: [{ channelId: "C0HELP" }] })).error
        ?.status,
    ).toBe(403);
    expect(
      (await patchAs(writer, { settings: { instructions: "x" } })).error
        ?.status,
    ).toBe(403);
    expect(
      (
        await h.apiClient.api
          .projects({ projectId })
          .integrations.slack.channels.get({ headers: writer.authHeaders })
      ).error?.status,
    ).toBe(403);
    expect((await h.startInstall(writer, projectId)).response.status).toBe(403);
  });
});
