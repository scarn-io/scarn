import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { createAppContext, type AppContext } from "@/lib/di";
import { CoreError } from "@/lib/errors";
import type { TimeProvider } from "@/lib/time-provider";
import type { StoreActor } from "@/store/store-entry/domain/store-actor";
import { createScarnTreaty } from "tests/treaty";
import { unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";

/** A clock tests can move. */
export const movableClock = (start: Date) => {
  let now = start;
  const clock: TimeProvider = {
    now: () => now,
    nowIso: () => now.toISOString(),
  };
  return {
    clock,
    advanceSeconds: (seconds: number) => {
      now = new Date(now.getTime() + seconds * 1000);
    },
  };
};

export const createStoreTestHarness = (timeProvider: TimeProvider) => {
  const appContext = createAppContext({ timeProvider });
  const app = createApp(appContext);
  const apiClient = createScarnTreaty(app);
  const deps = {
    storeEntryRepo: appContext.storeEntryRepo,
    projectRepo: appContext.projectRepo,
    usageMeterRepo: appContext.usageMeterRepo,
    createUserAuthorizationService: appContext.createUserAuthorizationService,
    timeProvider,
  };
  return { appContext, app, apiClient, deps };
};

export const userActor = (
  appContext: AppContext,
  userId: UuidV7,
): StoreActor => ({
  kind: "user",
  userAuthz: appContext.createUserAuthorizationService(userId),
});

/** A new user and a project they own (as admin). */
export const createOwnerAndProject = async (
  apiClient: ReturnType<typeof createScarnTreaty>,
  label: string,
): Promise<{ ownerId: UuidV7; projectId: UuidV7 }> => {
  const owner = await createTestUserAndSession({
    email: `store-${label}-${crypto.randomUUID()}@example.com`,
  });
  const project = await unwrapAsync(
    apiClient.api.projects.post(
      {
        name: `Store ${label} ${crypto.randomUUID()}`,
        description: null,
        gitUrl: "https://github.com/example/store.git",
      },
      { headers: owner.authHeaders },
    ),
  );
  return {
    ownerId: parseUuidV7(owner.userId),
    projectId: parseUuidV7(project.id),
  };
};

export const uniqueNamespace = (): string =>
  `ns-${crypto.randomUUID().slice(0, 8)}`;

/** The error `promise` rejects with; fails the test when it resolves. */
export const rejectionOf = async (
  promise: Promise<unknown>,
): Promise<CoreError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof CoreError) {
      return error;
    }
    throw error;
  }
  throw new Error("Expected the call to be refused");
};
