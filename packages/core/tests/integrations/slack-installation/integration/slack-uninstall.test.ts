/**
 * Uninstall (Phase 9 of `docs/plans/slack-integration.md`): Slack's
 * `app_uninstalled` and `tokens_revoked` revoke the workspace's
 * installation and stop its integrations, installing again restores them,
 * and removing the workspace's last integration removes the app from Slack.
 */
import { afterAll, describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  projectIntegrations,
  slackInboundEvents,
  slackInstallations,
} from "@/lib/db/schema";
import { runWithBackgroundTaskHost } from "@/lib/background-tasks";
import { signSlackRequest } from "@/integrations/slack-events/domain/verify-slack-signature";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { FAKE_SLACK_SIGNING_SECRET } from "tests/integrations/support/fake-slack";
import {
  createSlackHarness,
  type SlackHarness,
  type SlackTestUser,
} from "./slack-install-test-support";

const harnesses: SlackHarness[] = [];
const harness = () => {
  const created = createSlackHarness();
  harnesses.push(created);
  return created;
};

afterAll(async () => {
  for (const h of harnesses) {
    expect(h.bodies.join("\n")).not.toContain("xoxb-");
    await h.stop();
  }
});

const installationRow = async (teamId: string) => {
  const [row] = await getDb()
    .select()
    .from(slackInstallations)
    .where(eq(slackInstallations.teamId, teamId));
  return row ?? null;
};

const slackRowsFor = async (projectId: string) =>
  (
    await getDb()
      .select()
      .from(projectIntegrations)
      .where(eq(projectIntegrations.projectId, projectId))
  ).filter((row) => row.kind === "slack");

/** Posts a signed `event_callback` and waits for its processing; returns the stored row. */
const deliver = async (h: SlackHarness, event: Record<string, unknown>) => {
  const eventId = `Ev${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const body = JSON.stringify({
    team_id: h.slack.teamId,
    api_app_id: "A0SCARN",
    type: "event_callback",
    event_id: eventId,
    event_time: Math.floor(Date.now() / 1000),
    event,
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const tasks: Promise<unknown>[] = [];
  const response = await runWithBackgroundTaskHost(
    { waitUntil: (task) => tasks.push(task) },
    () =>
      h.app.handle(
        new Request("http://localhost/api/integrations/slack/events", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-slack-request-timestamp": String(timestamp),
            "x-slack-signature": signSlackRequest({
              rawBody: body,
              timestamp,
              signingSecret: FAKE_SLACK_SIGNING_SECRET,
            }),
          },
          body,
        }),
      ),
  );
  expect(response.status).toBe(200);
  while (tasks.length > 0) await Promise.allSettled(tasks.splice(0));
  const [row] = await getDb()
    .select()
    .from(slackInboundEvents)
    .where(eq(slackInboundEvents.eventId, eventId));
  return row;
};

const installedProjects = async (h: SlackHarness, count: number) => {
  const owner = await h.user("owner");
  const projectIds: UuidV7[] = [];
  for (let index = 0; index < count; index++) {
    const projectId = await h.project(owner);
    await h.install(owner, projectId);
    projectIds.push(projectId);
  }
  return { owner, projectIds };
};

const remove = async (
  h: SlackHarness,
  owner: SlackTestUser,
  projectId: UuidV7,
) => {
  const integrationId = await h.slackIntegrationId(owner, projectId);
  return h.record(
    await unwrapAsync(
      h.apiClient.api
        .projects({ projectId })
        .integrations({ integrationId })
        .delete(undefined, { headers: owner.authHeaders }),
    ),
  );
};

describe("Slack uninstall", () => {
  concurrentTest(
    "app_uninstalled revokes the installation and stops every linked integration",
    async () => {
      const h = harness();
      const { projectIds } = await installedProjects(h, 2);

      const row = await deliver(h, { type: "app_uninstalled" });

      expect(row).toMatchObject({
        status: "ignored",
        reason: "installation_removed",
      });
      const installation = await installationRow(h.slack.teamId);
      expect(installation?.status).toBe("revoked");
      expect(installation?.botTokenCiphertext).toBeNull();
      for (const projectId of projectIds) {
        const [integration] = await slackRowsFor(projectId);
        expect(integration?.status).toBe("error");
        expect(integration?.lastError).toContain(
          "Scarn was removed from the Slack workspace",
        );
      }
    },
  );

  concurrentTest(
    "tokens_revoked revokes only when it lists the installation's bot user",
    async () => {
      const h = harness();
      const { projectIds } = await installedProjects(h, 1);
      const projectId = projectIds[0] as UuidV7;

      const unrelated = await deliver(h, {
        type: "tokens_revoked",
        tokens: { oauth: ["U0PERSON"] },
      });
      expect(unrelated?.reason).toBe("bot_token_not_listed");
      expect((await installationRow(h.slack.teamId))?.status).toBe("active");
      expect((await slackRowsFor(projectId))[0]?.status).toBe("active");

      const ours = await deliver(h, {
        type: "tokens_revoked",
        tokens: { bot: ["U0SCARN"] },
      });
      expect(ours?.reason).toBe("tokens_revoked");
      expect((await installationRow(h.slack.teamId))?.status).toBe("revoked");
      expect((await slackRowsFor(projectId))[0]?.status).toBe("error");
    },
  );

  concurrentTest(
    "installing again restores the integrations the removal stopped",
    async () => {
      const h = harness();
      const { owner, projectIds } = await installedProjects(h, 2);
      await deliver(h, { type: "app_uninstalled" });

      await h.install(owner, projectIds[0] as UuidV7);

      const installation = await installationRow(h.slack.teamId);
      expect(installation?.status).toBe("active");
      expect(installation?.botTokenCiphertext).not.toBeNull();
      for (const projectId of projectIds) {
        const integrations = await slackRowsFor(projectId);
        expect(integrations).toHaveLength(1);
        expect(integrations[0]).toMatchObject({
          status: "active",
          lastError: null,
        });
      }
    },
  );

  concurrentTest(
    "removing one of two integrations keeps the installation",
    async () => {
      const h = harness();
      const { owner, projectIds } = await installedProjects(h, 2);

      const result = await remove(h, owner, projectIds[0] as UuidV7);

      expect(result).toEqual({ slackUninstall: null });
      expect(await slackRowsFor(projectIds[0] as string)).toEqual([]);
      expect(await slackRowsFor(projectIds[1] as string)).toHaveLength(1);
      expect((await installationRow(h.slack.teamId))?.status).toBe("active");
      expect(h.slack.callsTo("apps.uninstall")).toEqual([]);
    },
  );

  concurrentTest(
    "removing the last integration deletes the installation and uninstalls the app",
    async () => {
      const h = harness();
      const { owner, projectIds } = await installedProjects(h, 1);

      const result = await remove(h, owner, projectIds[0] as UuidV7);

      expect(result).toEqual({ slackUninstall: "confirmed" });
      expect(await slackRowsFor(projectIds[0] as string)).toEqual([]);
      expect(await installationRow(h.slack.teamId)).toBeNull();
      const [call, ...others] = h.slack.callsTo("apps.uninstall");
      expect(others).toEqual([]);
      expect(call?.bearerToken).toBe(h.slack.botToken);
      expect(h.slack.uninstalled).toBe(true);
    },
  );

  concurrentTest(
    "an uninstall Slack refuses is reported unconfirmed; the rows are still gone",
    async () => {
      const h = harness();
      const { owner, projectIds } = await installedProjects(h, 1);
      h.slack.failNext("apps.uninstall", {
        kind: "slack_error",
        error: "invalid_auth",
      });

      const result = await remove(h, owner, projectIds[0] as UuidV7);

      expect(result).toEqual({ slackUninstall: "unconfirmed" });
      expect(await installationRow(h.slack.teamId)).toBeNull();
    },
  );

  concurrentTest(
    "removing the last integration of a revoked installation deletes it without calling Slack",
    async () => {
      const h = harness();
      const { owner, projectIds } = await installedProjects(h, 1);
      await deliver(h, { type: "app_uninstalled" });

      const result = await remove(h, owner, projectIds[0] as UuidV7);

      expect(result).toEqual({ slackUninstall: "unconfirmed" });
      expect(await installationRow(h.slack.teamId)).toBeNull();
      expect(h.slack.callsTo("apps.uninstall")).toEqual([]);
    },
  );
});
