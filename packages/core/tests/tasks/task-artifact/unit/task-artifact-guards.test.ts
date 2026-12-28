import { describe, expect, vi } from "bun:test";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { ResourceNotFoundError, ResourceOwnershipError } from "@/lib/errors";
import { concurrentTest, fixedTimeProvider } from "tests/utils";
import { noopAnalytics } from "@/lib/analytics/analytics-port";
import { createArtifactUploadUrl } from "@/tasks/task-artifact/application/create-artifact-upload-url";
import { getArtifactDownloadUrl } from "@/tasks/task-artifact/application/get-artifact-download-url";
import { listTaskArtifacts } from "@/tasks/task-artifact/application/list-task-artifacts";
import { recordTaskArtifact } from "@/tasks/task-artifact/application/record-task-artifact";
import { deriveArtifactObjectKey } from "@/tasks/task-artifact/domain/artifact-object-key";
import { TaskRunEntity } from "@/tasks/task-run/domain/task-run-entity";
import type { ArtifactRepo } from "@/tasks/task-artifact/application/artifact-repo";
import type { TaskRunRepo } from "@/tasks/task-run/application/task-run-repo";
import type { ObjectStore } from "@/artifacts/object-store";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";

/**
 * Guards shared by every task-artifact use case: a missing Task Run is an err
 * Result, and the claim-carrying writes throw when the claim token is wrong.
 */

const NOW = new Date("2026-05-01T12:00:00.000Z");
const CLAIM_TOKEN = "claim-token";
const RELATIVE_PATH = "out.json";

type FakeExecutor = {
  transaction: <T>(cb: (tx: FakeExecutor) => Promise<T>) => Promise<T>;
};
const fakeDbExecutor = () => {
  const executor: FakeExecutor = {
    transaction: (cb) => cb(executor),
  };
  return executor as never;
};

const runningStep = (): TaskRunEntity =>
  TaskRunEntity.rehydrate({
    id: createUuidV7(),
    taskId: createUuidV7(),
    turn: 1,
    attempt: 1,
    projectId: createUuidV7(),
    workItemId: createUuidV7(),
    taskExecutionConfigId: createUuidV7(),
    kind: "agent",
    prompt: "Return a result payload.",
    status: "running",
    evaluatedAt: NOW,
    claimedBy: "worker-a",
    claimToken: CLAIM_TOKEN,
    claimedAt: NOW,
    leaseExpiresAt: new Date(NOW.getTime() + 60_000),
    startedAt: NOW,
  });

const fakeAuthz = (
  orgId: UuidV7 = createUuidV7(),
): UserAuthorizationService => ({
  actorId: createUuidV7(),
  hasProjectPermission: () => Promise.resolve(false),
  requireProjectMember: () =>
    Promise.reject(new Error("requireProjectMember is not used here")),
  requirePermissionOnProject: () => {
    throw new Error("requirePermissionOnProject is not used here");
  },
  requireProjectPermission: vi.fn(() =>
    Promise.resolve({ orgId, membership: null, isPublicNonMemberGrant: false }),
  ),
});

const fakeTaskRunRepo = (task: TaskRunEntity | null): TaskRunRepo =>
  ({
    loadClaim: vi.fn(() => Promise.resolve(task)),
    save: vi.fn((entity: TaskRunEntity) => Promise.resolve(entity)),
  }) as unknown as TaskRunRepo;

const fakeArtifactRepo = (): ArtifactRepo =>
  ({
    record: vi.fn(() => Promise.reject(new Error("record is not reached"))),
    listByTask: vi.fn(() => Promise.resolve([])),
    load: vi.fn(() => Promise.resolve(null)),
  }) as unknown as ArtifactRepo;

const fakeObjectStore = (): ObjectStore => ({
  putObject: () => Promise.resolve({ sizeBytes: 0 }),
  getObject: () => Promise.resolve(null),
  getObjectStream: () => Promise.resolve(null),
  getPresignedGetUrl: vi.fn(() => Promise.resolve("https://store.test/get")),
  getPresignedPutUrl: vi.fn(() => Promise.resolve("https://store.test/put")),
  deleteObject: () => Promise.resolve(),
  headObject: () => Promise.resolve(null),
  deletePrefix: () => Promise.resolve({ deletedCount: 0 }),
  copyObject: () => Promise.resolve(null),
});

type Fakes = {
  step: TaskRunEntity;
  userAuthz: UserAuthorizationService;
  taskRunRepo: TaskRunRepo;
  artifactRepo: ArtifactRepo;
  objectStore: ObjectStore;
};

const fakes = (task: "present" | "missing", step = runningStep()): Fakes => ({
  step,
  userAuthz: fakeAuthz(),
  taskRunRepo: fakeTaskRunRepo(task === "present" ? step : null),
  artifactRepo: fakeArtifactRepo(),
  objectStore: fakeObjectStore(),
});

const callCreateUploadUrl = (f: Fakes, claimToken = CLAIM_TOKEN) =>
  createArtifactUploadUrl(
    f.step.id,
    { claimToken, relativeStorePath: RELATIVE_PATH },
    {
      userAuthz: f.userAuthz,
      taskRunRepo: f.taskRunRepo,
      objectStore: f.objectStore,
      timeProvider: fixedTimeProvider(NOW),
      dbExecutor: fakeDbExecutor(),
    },
  );

const callRecordArtifact = (f: Fakes, claimToken = CLAIM_TOKEN) =>
  recordTaskArtifact(
    f.step.id,
    {
      claimToken,
      objectKey: deriveArtifactObjectKey({
        projectId: f.step.projectId,
        taskRunId: f.step.id,
        relativeStorePath: RELATIVE_PATH,
      }),
      relativeStorePath: RELATIVE_PATH,
      sizeBytes: 1,
    },
    {
      userAuthz: f.userAuthz,
      taskRunRepo: f.taskRunRepo,
      artifactRepo: f.artifactRepo,
      timeProvider: fixedTimeProvider(NOW),
      analytics: noopAnalytics,
      dbExecutor: fakeDbExecutor(),
    },
  );

const callGetDownloadUrl = (f: Fakes) =>
  getArtifactDownloadUrl(f.step.id, createUuidV7(), {
    userAuthz: f.userAuthz,
    taskRunRepo: f.taskRunRepo,
    artifactRepo: f.artifactRepo,
    objectStore: f.objectStore,
    timeProvider: fixedTimeProvider(NOW),
  });

const callListArtifacts = (f: Fakes) =>
  listTaskArtifacts(f.step.id, {
    userAuthz: f.userAuthz,
    taskRunRepo: f.taskRunRepo,
    artifactRepo: f.artifactRepo,
  });

describe("task-artifact use case guards", () => {
  concurrentTest.each([
    ["createArtifactUploadUrl", callCreateUploadUrl],
    ["recordTaskArtifact", callRecordArtifact],
    ["getArtifactDownloadUrl", callGetDownloadUrl],
    ["listTaskArtifacts", callListArtifacts],
  ] as const)(
    "%s returns a ResourceNotFoundError err Result when the step is missing",
    async (_name, call) => {
      const f = fakes("missing");

      const result = await call(f);

      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error).toBeInstanceOf(ResourceNotFoundError);
      expect(result.error.name).toBe("ResourceNotFoundError");
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(f.userAuthz.requireProjectPermission).not.toHaveBeenCalled();
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(f.artifactRepo.listByTask).not.toHaveBeenCalled();
    },
  );

  concurrentTest.each([
    ["createArtifactUploadUrl", callCreateUploadUrl],
    ["recordTaskArtifact", callRecordArtifact],
  ] as const)(
    "%s throws on claim ownership failure (wrong token)",
    async (_name, call) => {
      const f = fakes("present");

      // assertClaimOwnership throws rather than returning an err Result.
      let caught: unknown;
      try {
        await call(f, "wrong-token");
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(ResourceOwnershipError);
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(f.artifactRepo.record).not.toHaveBeenCalled();
      // eslint-disable-next-line @typescript-eslint/unbound-method
      expect(f.objectStore.getPresignedPutUrl).not.toHaveBeenCalled();
    },
  );
});
