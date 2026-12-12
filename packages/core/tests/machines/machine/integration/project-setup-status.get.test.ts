import { describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { usageMeters } from "@/lib/db/schema";
import { PLAN_LIMITS_CONFIG } from "@/billing/plan/domain/plan-limits";
import type { WorkSignalPresence } from "@/tasks/task-run/application/work-signal";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import {
  createTestUserAndSession,
  type TestUserAndSession,
} from "tests/projects/project/integration/auth-test-utils";
import { addProjectMember } from "tests/secrets/secret/integration/project-secret-test-support";
import { createSingleStepPipeline } from "tests/pipeline-definitions/pipeline-test-support";

const NOW = new Date("2026-12-11T12:00:00.000Z");
const PERIOD = "2026-12";
const SIGNAL_CAP = PLAN_LIMITS_CONFIG.free.maxSignalTokensPerMonth;

/** The DO's answer per project; a project not listed reads as unavailable. */
const connectedByProject = new Map<string, string[]>();
const fakePresence: WorkSignalPresence = {
  readConnectedMachines: (projectId) => {
    const machineIds = connectedByProject.get(projectId);
    return Promise.resolve(
      machineIds ? { status: "ok", machineIds } : { status: "unavailable" },
    );
  },
};

const createClient = (pushConfigured: boolean) =>
  createScarnTreaty(
    createApp(
      createAppContext({
        timeProvider: fixedTimeProvider(NOW),
        workSignalConnection: pushConfigured
          ? { url: "https://signal.example.com", tokenSecret: "secret" }
          : null,
        workSignalPresence: fakePresence,
      }),
    ),
  );

const apiClient = createClient(true);
const noPushClient = createClient(false);

const newUser = async (label: string) => {
  const email = `setup-status-${label}-${crypto.randomUUID()}@example.com`;
  const username = `ss-${label}-${crypto.randomUUID().slice(0, 8)}`;
  const user = await createTestUserAndSession({ email, username });
  return { ...user, email, username };
};

const signalTokensFor = async (orgId: UuidV7) => {
  const [row] = await getDb()
    .select({ signalTokens: usageMeters.signalTokens })
    .from(usageMeters)
    .where(and(eq(usageMeters.orgId, orgId), eq(usageMeters.period, PERIOD)));
  return row?.signalTokens ?? null;
};

/**
 * A project with machines recorded through the token route (with push off,
 * so no push session is metered) and claim polls through the claim route.
 */
const setUp = async () => {
  const owner = await newUser("owner");
  const project = await unwrapAsync(
    apiClient.api.projects.post(
      {
        name: "Setup Status Project",
        description: "Project for setup status tests",
        gitUrl: "https://github.com/example/test-project.git",
      },
      { headers: owner.authHeaders },
    ),
  );
  const projectId = parseUuidV7(project.id);
  const reportMachine = async (
    user: TestUserAndSession,
    machineId: string,
    machineName: string,
  ) => {
    const { error } = await noPushClient.api
      .projects({ projectId })
      ["work-signal-token"].post(
        {
          workerId: `worker-${machineId}`,
          machineId,
          machineName,
          providers: { ids: ["anthropic"], defaultModel: null },
        },
        { headers: user.authHeaders },
      );
    expect(error?.status).toBe(404);
  };
  const pollClaims = async (user: TestUserAndSession, machineId: string) => {
    const claims = await unwrapAsync(
      apiClient.api["task-runs"].claims.post(
        {
          projectId,
          workerId: `worker-${machineId}`,
          batchSize: 1,
          leaseDurationSeconds: 30,
          machineId,
        },
        { headers: user.authHeaders },
      ),
    );
    expect(claims).toEqual([]);
  };
  const status = (user: TestUserAndSession, client = apiClient) =>
    client.api
      .projects({ projectId })
      ["setup-status"].get({ headers: user.authHeaders });
  return { owner, project, projectId, reportMachine, pollClaims, status };
};

describe("GET /projects/:projectId/setup-status", () => {
  concurrentTest(
    "names the caller's machines and only counts other members' online ones",
    async () => {
      const { owner, project, projectId, reportMachine, status } =
        await setUp();
      const teammate = await newUser("teammate");
      await addProjectMember(apiClient, projectId, owner, teammate, "write");
      await reportMachine(owner, "owner-laptop", "owner-mbp");
      await reportMachine(owner, "owner-desktop", "owner-tower");
      await reportMachine(teammate, "teammate-box", "teammate-secret-host");
      connectedByProject.set(projectId, ["owner-laptop", "teammate-box"]);

      const body = await unwrapAsync(status(owner));

      expect(body).toEqual({
        project: { createdAt: project.createdAt, origin: null },
        presence: "online",
        mine: [
          {
            machineId: "owner-laptop",
            name: "owner-mbp",
            online: true,
            providers: { ids: ["anthropic"], defaultModel: null },
          },
          {
            machineId: "owner-desktop",
            name: "owner-tower",
            online: false,
            providers: { ids: ["anthropic"], defaultModel: null },
          },
        ],
        others: { online: 1 },
        firstPipelinePublished: false,
      });
      expect(JSON.stringify(body)).not.toContain("teammate");
    },
  );

  concurrentTest("is online from a teammate's machine alone", async () => {
    const { owner, projectId, reportMachine, status } = await setUp();
    const teammate = await newUser("teammate");
    await addProjectMember(apiClient, projectId, owner, teammate, "write");
    await reportMachine(teammate, "teammate-box", "teammate-host");
    connectedByProject.set(projectId, ["teammate-box"]);

    const body = await unwrapAsync(status(owner));

    expect(body.presence).toBe("online");
    expect(body.mine).toEqual([]);
    expect(body.others).toEqual({ online: 1 });
  });

  concurrentTest(
    "is offline when the DO has no sockets and nothing polled",
    async () => {
      const { owner, projectId, reportMachine, status } = await setUp();
      await reportMachine(owner, "idle-machine", "idle-host");
      connectedByProject.set(projectId, []);

      const body = await unwrapAsync(status(owner));

      expect(body.presence).toBe("offline");
      expect(body.mine[0]?.online).toBe(false);
    },
  );

  concurrentTest(
    "an empty claim poll keeps a socketless machine unknown",
    async () => {
      const { owner, projectId, reportMachine, pollClaims, status } =
        await setUp();
      await reportMachine(owner, "polling-machine", "polling-host");
      await pollClaims(owner, "polling-machine");
      connectedByProject.set(projectId, []);

      const body = await unwrapAsync(status(owner));

      expect(body.presence).toBe("unknown");
      expect(body.mine[0]?.online).toBeNull();
    },
  );

  concurrentTest("is unknown when the DO read fails", async () => {
    const { owner, reportMachine, status } = await setUp();
    await reportMachine(owner, "some-machine", "some-host");

    const body = await unwrapAsync(status(owner));

    expect(body.presence).toBe("unknown");
    expect(body.mine[0]?.online).toBeNull();
  });

  concurrentTest("is unknown when push is not configured", async () => {
    const { owner, projectId, reportMachine, status } = await setUp();
    await reportMachine(owner, "some-machine", "some-host");
    connectedByProject.set(projectId, []);

    const body = await unwrapAsync(status(owner, noPushClient));

    expect(body.presence).toBe("unknown");
    expect(body.mine[0]?.online).toBeNull();
  });

  concurrentTest(
    "is unknown over the push meter, and reading adds no usage",
    async () => {
      const { owner, project, projectId, reportMachine, status } =
        await setUp();
      const orgId = parseUuidV7(project.orgId);
      await reportMachine(owner, "some-machine", "some-host");
      connectedByProject.set(projectId, []);
      await getDb()
        .insert(usageMeters)
        .values({ orgId, period: PERIOD, planId: "free", signalTokens: SIGNAL_CAP })
        .onConflictDoUpdate({
          target: [usageMeters.orgId, usageMeters.period],
          set: { signalTokens: SIGNAL_CAP },
        });

      const body = await unwrapAsync(status(owner));

      expect(body.presence).toBe("unknown");
      expect(await signalTokensFor(orgId)).toBe(SIGNAL_CAP);
    },
  );

  concurrentTest(
    "a non-member gets 404, not the project's machines",
    async () => {
      const { owner, projectId, reportMachine, status } = await setUp();
      await reportMachine(owner, "owner-laptop", "owner-mbp");
      connectedByProject.set(projectId, ["owner-laptop"]);
      const stranger = await newUser("stranger");

      const { data, error } = await status(stranger);

      expect(data).toBeNull();
      expect(error?.status).toBe(404);
    },
  );

  concurrentTest("reports a published pipeline", async () => {
    const { owner, projectId, status } = await setUp();
    connectedByProject.set(projectId, []);
    await createSingleStepPipeline(apiClient, owner.authHeaders, projectId);

    const body = await unwrapAsync(status(owner));

    expect(body.firstPipelinePublished).toBe(true);
  });
});
