import { describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7, parseUuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  inboundEvents,
  inboundEventDispatches,
  projects,
} from "@/lib/db/schema";
import { DrizzleInboundEventRepo } from "@/integrations/inbound-events/infra/drizzle-inbound-event-repo";
import {
  GitHubAppProjectIntegration,
  SlackProjectIntegration,
} from "@/integrations/project-integration/domain/project-integration-entity";
import { DrizzleProjectIntegrationRepo } from "@/integrations/project-integration/infra/drizzle-project-integration-repo";
import {
  createSecretsTestClient,
  createSecretsTestUser,
} from "tests/secrets/secret/integration/secret-test-support";
import { unwrapAsync } from "tests/utils";
import { seedSlackInstallation } from "tests/integrations/support/slack-installation-fixture";

const setup = async () => {
  const client = createSecretsTestClient();
  const owner = await createSecretsTestUser();
  const makeProject = async () =>
    await unwrapAsync(
      client.api.projects.post(
        {
          name: `Deliveries ${crypto.randomUUID()}`,
          description: null,
          gitUrl: "https://github.com/example/deliveries.git",
        },
        { headers: owner.authHeaders },
      ),
    );
  const project = await makeProject();
  const other = await makeProject();
  const routes = client.api.projects({ projectId: project.id });
  return { client, owner, project, other, routes };
};

describe("project delivery routes", () => {
  test("isolates dispatches and payloads, includes safe repo-scoped no-rule and received events, filters and paginates", async () => {
    const { owner, project, other, routes } = await setup();
    const installationId = crypto.randomUUID();
    await new DrizzleProjectIntegrationRepo().create(
      GitHubAppProjectIntegration.create({
        projectId: parseUuidV7(project.id),
        installationId,
        scope: { repos: [{ id: 42, fullName: "example/shared" }] },
      }),
    );
    const insert = async (
      repoId: number,
      status: "processed" | "received",
      event = "workflow_run",
      installation: string = installationId,
    ) => {
      const id = createUuidV7();
      await getDb()
        .insert(inboundEvents)
        .values({
          id,
          externalId: id,
          source: "github",
          type: event,
          schemaVersion: 1,
          status,
          reason: status === "processed" ? "no_matching_rule" : null,
          receivedAt: new Date(),
          payloadJson: {
            event,
            action: "completed",
            installationId: installation,
            repo: { id: repoId, fullName: "example/shared" },
            payload: { secret: "DO_NOT_RETURN_PRIVATE_PAYLOAD" },
          },
        });
      return id;
    };
    const shared = await insert(42, "processed");
    const received = await insert(42, "received");
    const noRule = await insert(42, "processed");
    await insert(43, "processed");
    await insert(42, "processed", "workflow_run", "different-installation");
    const explicitlyDispatched = await insert(99, "processed", "issues");
    await getDb()
      .insert(inboundEventDispatches)
      .values([
        {
          id: createUuidV7(),
          inboundEventId: shared,
          projectId: project.id,
          outcome: "skipped",
          ruleKey: "ours",
          reason: "no_route",
        },
        {
          id: createUuidV7(),
          inboundEventId: shared,
          projectId: other.id,
          outcome: "failed",
          ruleKey: "PRIVATE_OTHER_RULE",
          reason: "PRIVATE_OTHER_REASON",
        },
        {
          id: createUuidV7(),
          inboundEventId: explicitlyDispatched,
          projectId: project.id,
          outcome: "skipped",
          reason: "no_matching_rule",
        },
      ]);
    const headers = owner.authHeaders;
    const listed = await unwrapAsync(routes.deliveries.get({ headers }));
    expect(new Set(listed.items.map((item) => item.id))).toEqual(
      new Set([shared, received, noRule, explicitlyDispatched]),
    );
    const serialized = JSON.stringify(listed);
    expect(serialized).not.toContain("DO_NOT_RETURN");
    expect(serialized).not.toContain("PRIVATE_OTHER");
    expect(serialized).not.toContain("payload");
    expect(listed.items.find((item) => item.id === shared)?.dispatches).toEqual(
      [
        {
          automationId: null,
          ruleKey: "ours",
          outcome: "skipped",
          reason: "no_route",
          taskId: null,
          runId: null,
        },
      ],
    );
    const filtered = await unwrapAsync(
      routes.deliveries.get({
        headers,
        query: { source: "github", event: "workflow_run", status: "received" },
      }),
    );
    expect(filtered.items.map((item) => item.id)).toEqual([received]);
    expect(filtered.items[0]?.action).toBe("completed");
    const first = await unwrapAsync(
      routes.deliveries.get({ headers, query: { limit: 1 } }),
    );
    expect(first.items).toHaveLength(1);
    expect(first.nextOffset).toBe(1);
    const second = await unwrapAsync(
      routes.deliveries.get({ headers, query: { limit: 1, offset: 1 } }),
    );
    expect(second.items[0]?.id).not.toBe(first.items[0]?.id);
    expect(
      (await routes.deliveries.get({ headers, query: { limit: 101 } })).status,
    ).toBe(422);
    const empty = await new DrizzleInboundEventRepo().listProjectDeliveries(
      createUuidV7(),
      { github: [], slack: [] },
      { limit: 30, offset: 0 },
    );
    expect(empty.items).toEqual([]);
  });

  test("rejects anonymous and signed-in nonmembers on both sensitive routes", async () => {
    const { routes, project, owner } = await setup();
    const outsider = await createSecretsTestUser();
    await getDb()
      .update(projects)
      .set({ visibility: "public" })
      .where(eq(projects.id, project.id));
    for (const route of [routes.deliveries, routes.integrations.readiness]) {
      expect((await route.get()).status).toBe(401);
      expect((await route.get({ headers: outsider.authHeaders })).status).toBe(
        404,
      );
    }
    await unwrapAsync(
      routes
        .members({ userId: outsider.userId })
        .role.put({ role: "read" }, { headers: owner.authHeaders }),
    );
    for (const route of [routes.deliveries, routes.integrations.readiness]) {
      expect((await route.get({ headers: outsider.authHeaders })).status).toBe(
        200,
      );
    }
  });

  test("associates undispatched Slack v2 by team and channel only, not legacy teamless events", async () => {
    const { owner, project, routes } = await setup();
    const teamId = `T${crypto.randomUUID()}`;
    await new DrizzleProjectIntegrationRepo().create(
      SlackProjectIntegration.create({
        projectId: parseUuidV7(project.id),
        installationRef: await seedSlackInstallation(teamId),
        scope: { teamId, channels: [{ channelId: "Cshared", name: "shared" }] },
      }),
    );
    const insert = async (team: string, channel: string, version = 2) => {
      const id = createUuidV7();
      await getDb()
        .insert(inboundEvents)
        .values({
          id,
          externalId: id,
          source: "slack",
          type: "app_mention",
          schemaVersion: version,
          status: "received",
          receivedAt: new Date(),
          payloadJson: {
            type: "app_mention",
            teamId: team,
            channel,
            text: "PRIVATE_MESSAGE",
          },
        });
      return id;
    };
    const visible = await insert(teamId, "Cshared");
    await insert(`other-${teamId}`, "Cshared");
    await insert(teamId, "Cother");
    await insert(teamId, "Cshared", 1);
    const listed = await unwrapAsync(
      routes.deliveries.get({
        headers: owner.authHeaders,
        query: { source: "slack" },
      }),
    );
    expect(listed.items.map((item) => item.id)).toEqual([visible]);
    expect(listed.items[0]?.dispatches).toEqual([]);
    expect(JSON.stringify(listed)).not.toContain("PRIVATE_MESSAGE");
  });
});
