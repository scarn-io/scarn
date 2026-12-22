import { beforeAll, describe, expect } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { CoreError } from "@/lib/errors";
import { projectMemberships } from "@/lib/db/schema";
import { applyStoreWrites } from "@/store/store-entry/application/apply-store-writes";
import { getStoreEntry } from "@/store/store-entry/application/get-store-entry";
import { getStoreUsage } from "@/store/store-entry/application/get-store-usage";
import { listStoreEntries } from "@/store/store-entry/application/list-store-entries";
import type {
  StoreActor,
  StoreGrant,
} from "@/store/store-entry/domain/store-actor";
import {
  CODE_STEP_NOW,
  startClaimedScheduledRun,
} from "tests/tasks/task-run/integration/task-run-code-step-test-support";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import {
  createOwnerAndProject,
  createStoreTestHarness,
  userActor,
  rejectionOf,
} from "./store-test-support";

describe("store entries: who may read and write", () => {
  const { appContext, apiClient, deps } = createStoreTestHarness(
    fixedTimeProvider(CODE_STEP_NOW),
  );
  let projectId: UuidV7;
  let ownerId: UuidV7;

  beforeAll(async () => {
    const setup = await createOwnerAndProject(apiClient, "authz");
    projectId = setup.projectId;
    ownerId = setup.ownerId;
    await applyStoreWrites(
      userActor(appContext, ownerId),
      { projectId, namespace: "shared", set: { k: { value: "v" } } },
      deps,
    );
  });

  const member = async (role: string | null) => {
    const user = await createTestUserAndSession({
      email: `store-authz-${crypto.randomUUID()}@example.com`,
    });
    const userId = user.userId as UuidV7;
    if (role) {
      await getDb()
        .insert(projectMemberships)
        .values({ projectId, userId, role });
    }
    return userId;
  };

  const write = (actor: StoreActor, namespace = "shared") =>
    applyStoreWrites(
      actor,
      {
        projectId,
        namespace,
        set: { [`w-${crypto.randomUUID()}`]: { value: 1 } },
      },
      deps,
    );
  const read = (actor: StoreActor, namespace = "shared") =>
    getStoreEntry(actor, { projectId, namespace, key: "k" }, deps);

  concurrentTest("a read member may read but not write", async () => {
    const actor = userActor(appContext, await member("read"));
    expect(await read(actor)).toMatchObject({ value: "v" });
    expect(await rejectionOf(write(actor))).toMatchObject({
      code: "PROJECT_FORBIDDEN",
    });
  });

  concurrentTest("a write member may read and write", async () => {
    const actor = userActor(appContext, await member("write"));
    expect(await read(actor)).toMatchObject({ value: "v" });
    await write(actor);
  });

  concurrentTest("a user outside the project may do neither", async () => {
    const actor = userActor(appContext, await member(null));
    expect((await rejectionOf(read(actor))).status).toBeGreaterThanOrEqual(400);
    expect(
      await rejectionOf(
        listStoreEntries(actor, { projectId, namespace: "shared" }, deps),
      ),
    ).toBeInstanceOf(CoreError);
    expect(
      await rejectionOf(getStoreUsage(actor, { projectId }, deps)),
    ).toBeInstanceOf(CoreError);
    expect(await rejectionOf(write(actor))).toBeInstanceOf(CoreError);
  });

  const taskRunActor = async (
    grants: StoreGrant[],
    claimedByUserId: UuidV7,
  ): Promise<StoreActor> => {
    const claim = await startClaimedScheduledRun(appContext, {
      projectId,
      claimedByUserId,
      grants: [],
    });
    return {
      kind: "taskRun",
      taskRunId: claim.task.id as UuidV7,
      projectId,
      claimedByUserId,
      grants,
    };
  };

  concurrentTest(
    "a Task run needs a grant on the namespace; write implies read",
    async () => {
      const reader = await taskRunActor(
        [{ action: "read", namespace: "shared" }],
        ownerId,
      );
      expect(await read(reader)).toMatchObject({ value: "v" });
      expect(await rejectionOf(write(reader))).toMatchObject({
        code: "STORE_GRANT_MISSING",
        status: 422,
      });
      expect(await rejectionOf(read(reader, "other"))).toMatchObject({
        code: "STORE_GRANT_MISSING",
      });

      const writer = await taskRunActor(
        [{ action: "write", namespace: "shared" }],
        ownerId,
      );
      expect(await read(writer)).toMatchObject({ value: "v" });
      const applied = await write(writer);
      expect(applied.written[0]).toMatchObject({
        updatedByUserId: ownerId,
        updatedByTaskRunId: writer.kind === "taskRun" ? writer.taskRunId : null,
      });
    },
  );

  concurrentTest(
    "a Task run with no store grants can't see usage",
    async () => {
      const none = await taskRunActor([], ownerId);
      expect(
        await rejectionOf(getStoreUsage(none, { projectId }, deps)),
      ).toMatchObject({
        code: "STORE_GRANT_MISSING",
      });
    },
  );

  concurrentTest(
    "a Task run's grant is capped by the claiming user's permission",
    async () => {
      const reader = await member("read");
      const run = await taskRunActor(
        [{ action: "write", namespace: "shared" }],
        reader,
      );
      expect(await read(run)).toMatchObject({ value: "v" });
      expect(await rejectionOf(write(run))).toMatchObject({
        code: "PROJECT_FORBIDDEN",
        status: 403,
      });
    },
  );

  concurrentTest("a Task run can't reach another project's store", async () => {
    const run = await taskRunActor(
      [{ action: "read", namespace: "shared" }],
      ownerId,
    );
    expect(
      await rejectionOf(
        getStoreEntry(
          run,
          { projectId: createUuidV7(), namespace: "shared", key: "k" },
          deps,
        ),
      ),
    ).toMatchObject({ status: 404 });
  });
});
