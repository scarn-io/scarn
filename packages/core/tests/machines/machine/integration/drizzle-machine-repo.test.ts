import { describe, expect } from "bun:test";
import { and, eq } from "drizzle-orm";
import { noopLogger } from "@scarn/observability/logging";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { machineProjects, machines, projects } from "@/lib/db/schema";
import { DrizzleMachineRepo } from "@/machines/machine/infra/drizzle-machine-repo";
import { concurrentTest } from "tests/utils";
import fixture from "../fixtures/connector-overrides/overrides.json";
import v1Fixture from "../fixtures/v1.json";

const repo = new DrizzleMachineRepo(noopLogger);
const NOW = new Date("2026-12-11T12:00:00.000Z");
const secondsLater = (seconds: number) =>
  new Date(NOW.getTime() + seconds * 1000);

const insertProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "Machine repo",
      slug: `machine-repo-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

const withProject = async (
  run: (projectId: UuidV7, userId: UuidV7) => Promise<void>,
) => {
  const projectId = await insertProject();
  const userId = createUuidV7();
  try {
    await run(projectId, userId);
  } finally {
    await getDb().delete(machines).where(eq(machines.userId, userId));
    await getDb().delete(projects).where(eq(projects.id, projectId));
  }
};

const lastPolledAt = async (
  userId: UuidV7,
  machineId: string,
  projectId: UuidV7,
) => {
  const [row] = await getDb()
    .select({ lastPolledAt: machineProjects.lastPolledAt })
    .from(machineProjects)
    .where(
      and(
        eq(machineProjects.userId, userId),
        eq(machineProjects.machineId, machineId),
        eq(machineProjects.projectId, projectId),
      ),
    );
  return row?.lastPolledAt;
};

const report = (userId: UuidV7, machineId = "m-0f3c9a") => ({
  userId,
  machineId,
  name: "dev-laptop",
  cliVersion: "1.4.0",
  providers: { ids: ["anthropic"], defaultModel: null },
});

describe("DrizzleMachineRepo", () => {
  concurrentTest(
    "records a report, links the project, and lists it by user and project",
    () =>
      withProject(async (projectId, userId) => {
        await repo.recordReport(report(userId), projectId);

        const [mine] = await repo.listByUser(userId);
        if (!mine) throw new Error("expected the machine to be listed");
        expect(mine).toMatchObject({
          userId,
          machineId: "m-0f3c9a",
          name: "dev-laptop",
          cliVersion: "1.4.0",
          providers: { ids: ["anthropic"], defaultModel: null },
        });
        expect(await repo.listByProject(projectId)).toEqual([
          { ...mine, projectId, lastPolledAt: null },
        ]);
      }),
  );

  concurrentTest(
    "a later report updates what it sends and keeps what it leaves null",
    () =>
      withProject(async (projectId, userId) => {
        const first = await repo.recordReport(report(userId), projectId);
        const second = await repo.recordReport(
          {
            userId,
            machineId: "m-0f3c9a",
            name: null,
            cliVersion: "1.5.0",
            providers: null,
          },
          projectId,
        );

        expect(first).toEqual({ inserted: true });
        expect(second).toEqual({ inserted: false });
        expect(await repo.listByUser(userId)).toMatchObject([
          {
            name: "dev-laptop",
            cliVersion: "1.5.0",
            providers: { ids: ["anthropic"] },
          },
        ]);
      }),
  );

  concurrentTest("a new machine with no name is named by its id", () =>
    withProject(async (projectId, userId) => {
      await repo.recordReport(
        {
          userId,
          machineId: "m-1",
          name: null,
          cliVersion: null,
          providers: null,
        },
        projectId,
      );
      expect(await repo.listByUser(userId)).toMatchObject([
        {
          name: "m-1",
          cliVersion: null,
          providers: { ids: [], defaultModel: null },
        },
      ]);
    }),
  );

  concurrentTest("records a poll at most once a minute per pair", () =>
    withProject(async (projectId, userId) => {
      await repo.recordReport(report(userId), projectId);
      const poll = (now: Date) =>
        repo.recordProjectPoll({
          userId,
          machineId: "m-0f3c9a",
          projectId,
          now,
        });

      expect(await poll(NOW)).toBe(true);
      expect(await poll(secondsLater(30))).toBe(false);
      expect(await lastPolledAt(userId, "m-0f3c9a", projectId)).toEqual(NOW);

      expect(await poll(secondsLater(60))).toBe(true);
      expect(await lastPolledAt(userId, "m-0f3c9a", projectId)).toEqual(
        secondsLater(60),
      );
    }),
  );

  concurrentTest(
    "a poll links a known machine to a project it has no token for",
    () =>
      withProject(async (projectId, userId) => {
        const otherProjectId = await insertProject();
        try {
          await repo.recordReport(report(userId), otherProjectId);
          expect(
            await repo.recordProjectPoll({
              userId,
              machineId: "m-0f3c9a",
              projectId,
              now: NOW,
            }),
          ).toBe(true);
          expect(await lastPolledAt(userId, "m-0f3c9a", projectId)).toEqual(
            NOW,
          );
        } finally {
          await getDb().delete(projects).where(eq(projects.id, otherProjectId));
        }
      }),
  );

  concurrentTest("a poll from an unknown machine writes nothing", () =>
    withProject(async (projectId, userId) => {
      expect(
        await repo.recordProjectPoll({
          userId,
          machineId: "never-reported",
          projectId,
          now: NOW,
        }),
      ).toBe(false);
      expect(await repo.listByProject(projectId)).toEqual([]);
    }),
  );

  concurrentTest("another user's machine with the same id is separate", () =>
    withProject(async (projectId, userId) => {
      const otherUserId = createUuidV7();
      try {
        await repo.recordReport(report(userId), projectId);
        await repo.recordReport(
          { ...report(otherUserId), name: "teammate-box" },
          projectId,
        );
        expect(await repo.listByUser(userId)).toMatchObject([
          { name: "dev-laptop" },
        ]);
        expect(await repo.listByProject(projectId)).toHaveLength(2);
      } finally {
        await getDb().delete(machines).where(eq(machines.userId, otherUserId));
      }
    }),
  );

  concurrentTest("remove deletes the machine and its project links", () =>
    withProject(async (projectId, userId) => {
      await repo.recordReport(report(userId), projectId);
      expect(await repo.remove(userId, "m-0f3c9a")).toBe(true);
      expect(await repo.remove(userId, "m-0f3c9a")).toBe(false);
      expect(await repo.listByUser(userId)).toEqual([]);
      expect(await repo.listByProject(projectId)).toEqual([]);
    }),
  );

  concurrentTest(
    "lists skip an unreadable row and read the v1 fixture as stored",
    () =>
      withProject(async (projectId, userId) => {
        await getDb()
          .insert(machines)
          .values([
            {
              userId,
              machineId: "fixture",
              name: "fixture-box",
              providersJson: v1Fixture.providersJson,
              schemaVersion: v1Fixture.schemaVersion,
            },
            {
              userId,
              machineId: "broken",
              name: "broken-box",
              providersJson: { ids: "anthropic" },
              schemaVersion: 1,
            },
          ]);
        expect(await repo.listByUser(userId)).toMatchObject([
          { machineId: "fixture", providers: v1Fixture.providersJson },
        ]);
        expect(projectId).toBeString();
      }),
  );

  concurrentTest(
    "stores a report's overrides per project, keeps them when omitted, and counts them",
    () =>
      withProject(async (projectId, userId) => {
        const keys = {
          connectorId: "datadog",
          methodId: "keys",
          envNames: ["DD_API_KEY", "DD_APPLICATION_KEY"],
        };
        await repo.recordReport(
          { ...report(userId, "m-a"), connectorOverrides: [keys] },
          projectId,
        );
        await repo.recordReport(
          { ...report(userId, "m-b"), connectorOverrides: [] },
          projectId,
        );
        await repo.recordReport(report(userId, "m-c"), projectId);
        expect(await repo.countOverridesByProject(projectId)).toEqual({
          datadog: 1,
        });

        await repo.recordReport(
          { ...report(userId, "m-b"), connectorOverrides: [keys] },
          projectId,
        );
        await repo.recordReport(report(userId, "m-a"), projectId);
        expect(await repo.countOverridesByProject(projectId)).toEqual({
          datadog: 2,
        });

        await repo.recordReport(
          { ...report(userId, "m-a"), connectorOverrides: [] },
          projectId,
        );
        expect(await repo.countOverridesByProject(projectId)).toEqual({
          datadog: 1,
        });
      }),
  );

  concurrentTest("the count skips an unreadable row", () =>
    withProject(async (projectId, userId) => {
      await repo.recordReport(report(userId, "m-a"), projectId);
      await repo.recordReport(report(userId, "m-b"), projectId);
      await getDb()
        .update(machineProjects)
        .set({ connectorOverridesJson: [{ connectorId: "datadog" }] })
        .where(
          and(
            eq(machineProjects.machineId, "m-a"),
            eq(machineProjects.userId, userId),
          ),
        );
      await getDb()
        .update(machineProjects)
        .set({ connectorOverridesJson: fixture.connectorOverridesJson })
        .where(
          and(
            eq(machineProjects.machineId, "m-b"),
            eq(machineProjects.userId, userId),
          ),
        );
      expect(await repo.countOverridesByProject(projectId)).toEqual({
        datadog: 1,
      });
    }),
  );
});
