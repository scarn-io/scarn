/**
 * The Slack install round trip (Phase 3 of `docs/plans/slack-integration.md`)
 * through the API and `FakeSlack`: `GET /integrations/slack/install` signs a
 * single-use `state`, `GET /integrations/slack/callback` checks it before
 * exchanging the code, stores one installation per workspace (encrypted
 * token) and connects the project with no channels. Every Slack route is
 * 404 when Slack isn't configured.
 */
import { afterAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { projectIntegrations, slackInstallations } from "@/lib/db/schema";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { concurrentTest } from "tests/utils";
import {
  createSlackHarness,
  type SlackHarness,
} from "./slack-install-test-support";

const harnesses: SlackHarness[] = [];
const harness = (options?: { configured?: boolean }) => {
  const created = createSlackHarness(options);
  harnesses.push(created);
  return created;
};

afterAll(async () => {
  for (const h of harnesses) {
    expect(h.bodies.join("\n")).not.toContain("xoxb-");
    await h.stop();
  }
});

const installationRows = (teamId: string) =>
  getDb()
    .select()
    .from(slackInstallations)
    .where(eq(slackInstallations.teamId, teamId));

const slackRowsFor = async (projectId: string) =>
  (
    await getDb()
      .select()
      .from(projectIntegrations)
      .where(eq(projectIntegrations.projectId, projectId))
  ).filter((row) => row.kind === "slack");

describe("Slack install flow", () => {
  concurrentTest(
    "the round trip stores one encrypted installation and one integration with no channels",
    async () => {
      const h = harness();
      const owner = await h.user("owner");
      const projectId = await h.project(owner);

      const { response, state } = await h.startInstall(owner, projectId);
      expect(response.status).toBe(302);
      const authorize = new URL(response.headers.get("location") ?? "");
      expect(authorize.origin + authorize.pathname).toBe(
        "https://slack.com/oauth/v2/authorize",
      );
      expect(authorize.searchParams.get("client_id")).toBe("fake-client-id");
      expect(authorize.searchParams.get("scope")).toContain(
        "app_mentions:read",
      );

      h.slack.oauthCodes.add("round-trip-code");
      const landed = await h.callback(owner, {
        code: "round-trip-code",
        state: state ?? "",
      });
      expect(landed.pathname).toBe("/connected");
      expect(landed.searchParams.get("service")).toBe("slack");
      expect(landed.searchParams.get("status")).toBe("ok");
      const back = new URL(landed.searchParams.get("backTo") ?? "", landed.origin);
      expect(back.origin).toBe(landed.origin);
      expect(back.pathname).toMatch(/^\/[^/]+\/[^/]+\/settings\/connections$/);
      expect(back.search).toBe("?service=slack");

      const [row, ...others] = await installationRows(h.slack.teamId);
      expect(others).toEqual([]);
      expect(row).toMatchObject({
        teamName: "Fake Team",
        botUserId: "U0SCARN",
        status: "active",
        credentialVersion: 1,
        installedByUserId: owner.userId,
      });
      expect(row?.botTokenCiphertext?.toString("utf8")).not.toContain(
        h.slack.botToken,
      );

      const listed = await h.listIntegrations(owner, projectId);
      expect(listed).toHaveLength(1);
      expect(listed[0]).toMatchObject({
        kind: "slack",
        teamId: h.slack.teamId,
        teamName: "Fake Team",
        channels: [],
        setup: {
          installed: true,
          channelsChosen: false,
          botInChannels: null,
          firstMentionAccepted: false,
        },
      });
      expect(landed.searchParams.has("integrationId")).toBe(false);
      expect(h.analytics.callsFor("slack_app_installed")).toEqual([
        {
          distinctId: owner.userId,
          event: "slack_app_installed",
          properties: { intent: "connect", new_installation: true },
        },
      ]);
    },
  );

  concurrentTest(
    "a second project in the same workspace reuses the installation; installing again reinstalls",
    async () => {
      const h = harness();
      const owner = await h.user("owner");
      const first = await h.project(owner, "First");
      const second = await h.project(owner, "Second");

      await h.install(owner, first);
      const [before] = await installationRows(h.slack.teamId);
      await h.install(owner, second);
      await h.install(owner, second);

      const rows = await installationRows(h.slack.teamId);
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(before?.id ?? "");
      expect(rows[0]?.credentialVersion).toBe(3);
      expect(await slackRowsFor(first)).toHaveLength(1);
      const secondRows = await slackRowsFor(second);
      expect(secondRows).toHaveLength(1);
      expect(secondRows[0]?.slackInstallationId).toBe(before?.id ?? "");
      expect(
        h.analytics
          .callsFor("slack_app_installed")
          .map((call) => call.properties),
      ).toEqual([
        { intent: "connect", new_installation: true },
        { intent: "connect", new_installation: false },
        { intent: "reconnect", new_installation: false },
      ]);

      const channels = await h.apiClient.api
        .projects({ projectId: second })
        .integrations.slack.channels.get({ headers: owner.authHeaders });
      expect(channels.error).toBeNull();
    },
  );

  concurrentTest(
    "a bad, someone else's or replayed state is rejected",
    async () => {
      const h = harness();
      const owner = await h.user("owner");
      const other = await h.user("other");
      const projectId = await h.project(owner);

      h.slack.oauthCodes.add("tampered");
      const tampered = await h.callback(owner, {
        code: "tampered",
        state: "e30.bm90LWEtc2lnbmF0dXJl",
      });
      expect(tampered.searchParams.get("status")).toBe("error");
      expect(tampered.searchParams.get("backTo")).toBe("/dashboard");
      expect(tampered.searchParams.has("slack_error")).toBe(false);

      const { state } = await h.startInstall(owner, projectId);
      h.slack.oauthCodes.add("not-yours");
      const wrongUser = await h.callback(other, {
        code: "not-yours",
        state: state ?? "",
      });
      expect(wrongUser.searchParams.get("status")).toBe("error");
      expect(wrongUser.searchParams.get("backTo")).toBe("/dashboard");

      h.slack.oauthCodes.add("first-use");
      expect(
        (
          await h.callback(owner, { code: "first-use", state: state ?? "" })
        ).searchParams.get("status"),
      ).toBe("ok");
      h.slack.oauthCodes.add("second-use");
      const replayed = await h.callback(owner, {
        code: "second-use",
        state: state ?? "",
      });
      expect(replayed.searchParams.get("status")).toBe("error");
      expect(h.slack.callsTo("oauth.v2.access")).toHaveLength(1);
      expect(h.slack.oauthCodes.has("second-use")).toBe(true);
      expect(h.slack.oauthCodes.has("tampered")).toBe(true);
    },
  );

  concurrentTest("an expired state is rejected", async () => {
    const h = harness();
    const owner = await h.user("owner");
    const projectId = await h.project(owner);
    const { state } = await h.startInstall(owner, projectId);
    h.clock.offsetMs = 11 * 60 * 1000;
    h.slack.oauthCodes.add("too-late");
    const expired = await h.callback(owner, {
      code: "too-late",
      state: state ?? "",
    });
    expect(expired.searchParams.get("status")).toBe("error");
    expect(await installationRows(h.slack.teamId)).toEqual([]);
  });

  concurrentTest(
    "access_denied redirects back as cancelled and stores nothing",
    async () => {
      const h = harness();
      const owner = await h.user("owner");
      const projectId = await h.project(owner);
      const { state } = await h.startInstall(owner, projectId);

      const landed = await h.callback(owner, {
        error: "access_denied",
        state: state ?? "",
      });

      expect(landed.pathname).toBe("/connected");
      expect(landed.searchParams.get("status")).toBe("error");
      expect(landed.searchParams.get("reason")).toBe("cancelled");
      expect(h.slack.callsTo("oauth.v2.access")).toEqual([]);
      expect(await installationRows(h.slack.teamId)).toEqual([]);
      expect(await slackRowsFor(projectId)).toEqual([]);
      expect(h.analytics.callsFor("slack_app_installed")).toEqual([]);
    },
  );

  concurrentTest(
    "starting or finishing an install needs integrations:write",
    async () => {
      const h = harness();
      const owner = await h.user("owner");
      const writer = await h.user("writer");
      const projectId = await h.project(owner);
      await h.addMember(projectId, owner, writer, "write");

      const { response } = await h.startInstall(writer, projectId);
      expect(response.status).toBe(403);
      expect(h.slack.callsTo("oauth.v2.access")).toEqual([]);
    },
  );

  concurrentTest(
    "a returnTo on another origin is dropped for the project's settings",
    async () => {
      const h = harness();
      const owner = await h.user("owner");
      const projectId = await h.project(owner);
      h.slack.oauthCodes.add("elsewhere");
      const { state } = await h.startInstall(
        owner,
        projectId,
        "https://evil.example/steal",
      );
      const landed = await h.callback(owner, {
        code: "elsewhere",
        state: state ?? "",
      });
      expect(landed.origin).toBe("http://localhost:1111");
      expect(landed.pathname).toBe("/connected");
      expect(landed.searchParams.get("status")).toBe("ok");
      expect(landed.searchParams.get("backTo")).toMatch(/\/settings\/connections\?service=slack$/);
    },
  );

  concurrentTest(
    "every Slack route is 404 when Slack isn't configured",
    async () => {
      const h = harness({ configured: false });
      const owner = await h.user("owner");
      const projectId = await h.project(owner);
      const integrationId = createUuidV7();

      expect((await h.startInstall(owner, projectId)).response.status).toBe(
        404,
      );
      expect(
        (await h.get("/integrations/slack/callback?state=x&code=y", owner))
          .status,
      ).toBe(404);
      const project = h.apiClient.api.projects({ projectId });
      expect(
        (
          await project.integrations.slack.channels.get({
            headers: owner.authHeaders,
          })
        ).error?.status,
      ).toBe(404);
      const item = project.integrations({ integrationId }).slack;
      expect(
        (await item.get({ headers: owner.authHeaders })).error?.status,
      ).toBe(404);
      expect(
        (await item.patch({ channels: [] }, { headers: owner.authHeaders }))
          .error?.status,
      ).toBe(404);
    },
  );
});
