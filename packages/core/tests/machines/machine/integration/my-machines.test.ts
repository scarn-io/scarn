import { describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import {
  createTestUserAndSession,
  type TestUserAndSession,
} from "tests/projects/project/integration/auth-test-utils";

const NOW = new Date("2026-12-11T12:00:00.000Z");

const apiClient = createScarnTreaty(
  createApp(
    createAppContext({
      timeProvider: fixedTimeProvider(NOW),
      workSignalConnection: null,
    }),
  ),
);

const newUserWithProject = async () => {
  const user = await createTestUserAndSession({
    email: `my-machines-${crypto.randomUUID()}@example.com`,
  });
  const project = await unwrapAsync(
    apiClient.api.projects.post(
      {
        name: "My Machines Project",
        description: "Project for machine route tests",
        gitUrl: "https://github.com/example/test-project.git",
      },
      { headers: user.authHeaders },
    ),
  );
  const reportMachine = async (machineId: string, machineName: string) => {
    await apiClient.api
      .projects({ projectId: parseUuidV7(project.id) })
      ["work-signal-token"].post(
        { workerId: "worker", machineId, machineName, cliVersion: "1.2.3" },
        { headers: user.authHeaders },
      );
  };
  return { user, reportMachine };
};

const listMine = (user: TestUserAndSession) =>
  apiClient.api.me.machines.get({ headers: user.authHeaders });

describe("/me/machines", () => {
  concurrentTest("lists only the caller's machines", async () => {
    const me = await newUserWithProject();
    const other = await newUserWithProject();
    await me.reportMachine("my-laptop", "my-mbp");
    await other.reportMachine("their-laptop", "their-mbp");

    const machines = await unwrapAsync(listMine(me.user));

    expect(machines).toHaveLength(1);
    expect(machines[0]).toMatchObject({
      machineId: "my-laptop",
      name: "my-mbp",
      cliVersion: "1.2.3",
      providers: { ids: [], defaultModel: null },
    });
  });

  concurrentTest("removes the caller's machine", async () => {
    const me = await newUserWithProject();
    await me.reportMachine("my-laptop", "my-mbp");

    const removed = await unwrapAsync(
      apiClient.api.me
        .machines({ machineId: "my-laptop" })
        .delete(undefined, { headers: me.user.authHeaders }),
    );

    expect(removed).toEqual({ deleted: true });
    expect(await unwrapAsync(listMine(me.user))).toEqual([]);
  });

  concurrentTest(
    "404s on another user's machine and leaves it in place",
    async () => {
      const me = await newUserWithProject();
      const other = await newUserWithProject();
      await other.reportMachine("their-laptop", "their-mbp");

      const { data, error } = await apiClient.api.me
        .machines({ machineId: "their-laptop" })
        .delete(undefined, { headers: me.user.authHeaders });

      expect(data).toBeNull();
      expect(error?.status).toBe(404);
      expect(await unwrapAsync(listMine(other.user))).toHaveLength(1);
    },
  );
});
