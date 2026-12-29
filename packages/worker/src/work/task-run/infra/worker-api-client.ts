import { createTaskPlaneClient } from "@scarn/sdk/client";
import {
  ApiTokenAuthError,
  createApiTokenSource,
  createAuthenticatedFetch,
} from "@scarn/sdk/auth";
import { loadTaskLogLines, type TaskLogsClient } from "@scarn/shared-core";
import { parseUuidV7 } from "../../../common/contracts/uuid-v7";
import type {
  TaskRunWorkerClient,
  TaskRunWorkItemsApiResponse,
} from "../contracts/process-project-work-types";
import type { TaskRunWorkerContextContract } from "../contracts/task-run-contracts";
import {
  ProjectUnavailableError,
  projectUnavailableStatus,
} from "../contracts/project-unavailable-error";
import { logFeedLimitErrorFromHttp } from "../contracts/log-feed-errors";
import { logWorkWarn } from "../application/work-logger";
import {
  MANAGED_CONNECTION_NOT_READY_ERROR_CODE,
  ManagedConnectionNotReadyError,
} from "../application/managed-connection-not-ready-error";
import { McpConnectionAuthRejectedError } from "../application/mcp-connection-auth-rejected-error";
import { retrySealWhileBlocked } from "../application/retry-seal-while-blocked";
import { MCP_CONNECTION_AUTH_INVALID_ERROR_CODE } from "./mcp-server-ref-resolver";
import { fetchAuthenticatedSession } from "../../../auth/session/application/fetch-authenticated-session";
import { WorkerAuthError } from "../../../auth/session/domain/worker-auth-error";
import {
  type AuthProfileReader,
  createAuthProfileReader,
} from "../../../auth/session/infra/auth-profile-reader";

export type TaskPlaneWorkerClient = TaskRunWorkerClient;

type TaskPlaneClient = Pick<
  ReturnType<typeof createTaskPlaneClient>,
  "getTaskRun" | "getTaskLogArchive" | "readTaskLogs"
>;

/**
 * Adapts the plane client's log reads to `@scarn/shared-core`'s
 * {@link TaskLogsClient}. The plane client already sends the bearer token.
 */
export function toTaskLogsClient(planeClient: TaskPlaneClient): TaskLogsClient {
  return {
    taskRuns: {
      getTaskLogArchive: ({ path }: { path: { taskRunId: string } }) =>
        planeClient.getTaskLogArchive({ taskRunId: path.taskRunId }),
      readTaskLogs: ({
        path,
        query,
      }: {
        path: { taskRunId: string };
        query: { from: number; limit: number };
      }) => planeClient.readTaskLogs({ taskRunId: path.taskRunId, ...query }),
    },
  };
}

/**
 * Reads another Task's log lines. `loadTaskLogLines` picks the archive or the
 * live feed from `completedAt`, which the worker context does not carry, so
 * the Task is fetched first.
 */
export function buildLoadTaskLogLines(
  planeClient: TaskPlaneClient,
): NonNullable<TaskRunWorkerClient["loadTaskLogLines"]> {
  const logsClient = toTaskLogsClient(planeClient);
  return async ({ taskRunId }) => {
    const task = await planeClient.getTaskRun({ taskRunId });
    const completedAt =
      typeof task.completedAt === "string" ? task.completedAt : null;
    return await loadTaskLogLines(logsClient, { id: taskRunId, completedAt });
  };
}

export type TaskPlaneWorkerClientOptions = {
  /**
   * The user this worker must act as. Every call fails with
   * `WorkerAuthError("user_changed")` once `auth.jsonc` holds a different
   * user for the base URL. Defaults to the user signed in at creation.
   */
  expectedUserId?: string | undefined;
  /** Overrides the cached `auth.jsonc` reader (tests). */
  readProfile?: AuthProfileReader | undefined;
  /** Resolves the user a token belongs to; defaults to the session endpoint. */
  resolveUserId?:
    | ((input: { baseUrl: string; accessToken: string }) => Promise<string>)
    | undefined;
  /** Waits between retries of a blocked seal; defaults to a timer (tests). */
  sleep?: ((milliseconds: number) => Promise<void>) | undefined;
};

const sleepFor = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });

async function resolveSessionUserId(input: {
  baseUrl: string;
  accessToken: string;
}): Promise<string> {
  return (await fetchAuthenticatedSession(input)).user.id;
}

function requireProfile(
  readProfile: AuthProfileReader,
  baseUrl: string,
  userId: string,
) {
  const profile = readProfile(baseUrl);
  if (!profile) {
    throw new WorkerAuthError(
      "auth_missing",
      `Not signed in to ${baseUrl}. Run \`scarn auth login\` to authenticate.`,
    );
  }
  if (profile.userId !== undefined && profile.userId !== userId) {
    throw new WorkerAuthError(
      "user_changed",
      `The user signed in to ${baseUrl} changed; this worker runs as ${userId}.`,
    );
  }
  return profile;
}

/** A 403 about the run's request, not the worker's credentials: the run fails, the worker keeps going. */
const SECRET_NOT_REFERENCED = "SECRET_NOT_REFERENCED";

async function readErrorCode(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.clone().json();
    return typeof body === "object" &&
      body !== null &&
      "code" in body &&
      typeof body.code === "string"
      ? body.code
      : undefined;
  } catch {
    return undefined;
  }
}

async function throwIfLogFeedLimited(response: Response) {
  if (response.status !== 413 && response.status !== 429) return;
  const error = logFeedLimitErrorFromHttp(
    response.status,
    await readErrorCode(response),
  );
  if (error !== null) throw error;
}

async function throwIfProjectUnavailable(response: Response, baseUrl: string) {
  if (response.status !== 403 && response.status !== 404) return;
  const status = projectUnavailableStatus(
    response.status,
    await readErrorCode(response),
  );
  if (status === null) return;
  throw new ProjectUnavailableError(
    status,
    status === 404
      ? `${baseUrl} no longer has this project (HTTP 404).`
      : `The worker's user may no longer work on this project at ${baseUrl} (HTTP 403).`,
  );
}

/**
 * A work-item route's answer as `{ status, body }`, for the step bridge to
 * relay. A project the claiming user lost (which the response hook raises as
 * {@link ProjectUnavailableError}) comes back as its 403/404 and code; any
 * other failure rejects.
 */
async function relayWorkItemsAnswer(
  call: () => Promise<{ data?: unknown; error?: unknown; response: Response }>,
): Promise<TaskRunWorkItemsApiResponse> {
  try {
    const result = await call();
    return {
      status: result.response.status,
      body: result.error ?? result.data,
    };
  } catch (error) {
    if (error instanceof ProjectUnavailableError) {
      return {
        status: error.status,
        body: {
          detail: error.message,
          code:
            error.status === 404 ? "PROJECT_NOT_FOUND" : "PROJECT_FORBIDDEN",
        },
      };
    }
    throw error;
  }
}

/**
 * The worker's API client. Requests carry a short-lived API token minted
 * from the session token in `auth.jsonc`, which is read for every request
 * (cached until the file changes), so a long-running worker picks up a
 * re-login or rotated token. An expired API token is refreshed and the
 * request retried once. Calls fail with a typed {@link WorkerAuthError} when
 * the profile is gone, belongs to another user, the session is rejected
 * while minting, or the server answers 401 after the retry or 403.
 */
export async function createTaskPlaneWorkerClient(
  baseUrl: string,
  options: TaskPlaneWorkerClientOptions = {},
): Promise<TaskPlaneWorkerClient> {
  const readProfile = options.readProfile ?? createAuthProfileReader();
  const initialProfile = readProfile(baseUrl);
  if (!initialProfile) {
    throw new WorkerAuthError(
      "auth_missing",
      `Not signed in to ${baseUrl}. Run \`scarn auth login\` to authenticate.`,
    );
  }
  const signedInUserId = await (options.resolveUserId ?? resolveSessionUserId)({
    baseUrl,
    accessToken: initialProfile.accessToken,
  });
  const userId = options.expectedUserId ?? signedInUserId;
  if (signedInUserId !== userId) {
    throw new WorkerAuthError(
      "user_changed",
      `The user signed in to ${baseUrl} changed; this worker runs as ${userId}.`,
    );
  }

  const authenticatedFetch = createAuthenticatedFetch(
    createApiTokenSource({
      baseUrl,
      getSessionToken: () =>
        requireProfile(readProfile, baseUrl, userId).accessToken,
    }),
  );
  const planeClient = createTaskPlaneClient(baseUrl, {
    fetch: async (input, init) => {
      try {
        return await authenticatedFetch(input, init);
      } catch (error) {
        if (error instanceof ApiTokenAuthError) {
          throw new WorkerAuthError(
            "auth_rejected",
            `${baseUrl} rejected the worker's credentials (${error.status === undefined ? error.message : `HTTP ${String(error.status)}`}). Run \`scarn auth login\` to authenticate.`,
          );
        }
        throw error;
      }
    },
    onResponse: async (response) => {
      await throwIfProjectUnavailable(response, baseUrl);
      await throwIfLogFeedLimited(response);
      if (
        response.status === 401 ||
        (response.status === 403 &&
          (await readErrorCode(response)) !== SECRET_NOT_REFERENCED)
      ) {
        throw new WorkerAuthError(
          "auth_rejected",
          `${baseUrl} rejected the worker's credentials (HTTP ${String(response.status)}). Run \`scarn auth login\` to authenticate.`,
        );
      }
    },
  });

  const sleep = options.sleep ?? sleepFor;
  const retrySeal = <T>(
    kind: string,
    taskRunId: string,
    seal: () => Promise<T>,
  ) =>
    retrySealWhileBlocked(seal, {
      sleep,
      onBlocked: ({ code, attempt, retryInMs }) => {
        logWorkWarn(
          "step",
          `The server asked to wait before the ${kind}; retrying`,
          {
            taskRunId,
            code,
            attempt,
            retryInMs,
          },
        );
      },
    });

  return {
    ...planeClient,
    userId: parseUuidV7(userId),
    completeTaskRun: (input) =>
      retrySeal("completion", input.taskRunId, () =>
        planeClient.completeTaskRun(input),
      ),
    failTaskRun: (input) =>
      retrySeal("failure report", input.taskRunId, () =>
        planeClient.failTaskRun(input),
      ),
    yieldTaskRun: (input) =>
      retrySeal("yield", input.taskRunId, () =>
        planeClient.yieldTaskRun(input),
      ),
    apiBaseUrl: baseUrl,
    claimTaskRuns: async (input) =>
      (await planeClient.claimTaskRuns(input)).map((claim) => ({
        ...claim,
        task: { ...claim.task, id: parseUuidV7(claim.task.id) },
      })),
    getTaskRunWorkerContext: async (input) =>
      (await planeClient.getTaskRunWorkerContext(
        input,
      )) as TaskRunWorkerContextContract,
    reportTaskRunBaseCommit: async (input) =>
      await planeClient.reportTaskRunBaseCommit(input),
    loadTaskLogLines: buildLoadTaskLogLines(planeClient),
    workItems: {
      upsertTaskRunWorkItems: (input) =>
        relayWorkItemsAnswer(() => planeClient.upsertTaskRunWorkItems(input)),
      createTaskRunWorkItem: (input) =>
        relayWorkItemsAnswer(() => planeClient.createTaskRunWorkItem(input)),
      latestTaskRunSourceUpdate: (input) =>
        relayWorkItemsAnswer(() =>
          planeClient.latestTaskRunSourceUpdate(input),
        ),
    },
    store: {
      getTaskRunStoreEntry: (input) =>
        relayWorkItemsAnswer(() => planeClient.getTaskRunStoreEntry(input)),
      listTaskRunStoreEntries: (input) =>
        relayWorkItemsAnswer(() => planeClient.listTaskRunStoreEntries(input)),
      applyTaskRunStoreWrites: (input) =>
        relayWorkItemsAnswer(() => planeClient.applyTaskRunStoreWrites(input)),
    },
    files: {
      listTaskRunFiles: (input) =>
        relayWorkItemsAnswer(() => planeClient.listTaskRunFiles(input)),
      getTaskRunFile: (input) =>
        relayWorkItemsAnswer(() => planeClient.getTaskRunFile(input)),
      getTaskRunFileDownloadUrl: (input) =>
        relayWorkItemsAnswer(() =>
          planeClient.getTaskRunFileDownloadUrl(input),
        ),
      createTaskRunFileUpload: (input) =>
        relayWorkItemsAnswer(() => planeClient.createTaskRunFileUpload(input)),
      recordTaskRunFileUpload: (input) =>
        relayWorkItemsAnswer(() => planeClient.recordTaskRunFileUpload(input)),
      moveTaskRunFiles: (input) =>
        relayWorkItemsAnswer(() => planeClient.moveTaskRunFiles(input)),
      deleteTaskRunFiles: (input) =>
        relayWorkItemsAnswer(() => planeClient.deleteTaskRunFiles(input)),
    },
    issueTaskRunGitCredential: async (input) => {
      const result = await planeClient.issueTaskRunGitCredential(input);
      if (result.error === undefined) {
        return { ok: true, credential: result.data };
      }
      return {
        ok: false,
        status: result.response.status,
        code: (await readErrorCode(result.response)) ?? null,
      };
    },
    registerTaskRunManagedLaunch: async (input) => {
      const result = await planeClient.registerTaskRunManagedLaunch(input);
      if (result.error !== undefined) {
        const problem: {
          code?: string;
          detail?: string;
          meta?: Record<string, unknown>;
        } = result.error;
        if (
          result.response.status === 409 &&
          problem.code === MANAGED_CONNECTION_NOT_READY_ERROR_CODE
        ) {
          throw new ManagedConnectionNotReadyError(problem.meta);
        }
        if (problem.code === MCP_CONNECTION_AUTH_INVALID_ERROR_CODE) {
          throw new McpConnectionAuthRejectedError(problem.detail);
        }
        throw new Error(JSON.stringify(result.error));
      }
      return {
        entries: result.data.entries,
        connectionChoices: result.data.connectionChoices ?? {},
      };
    },
    issueWorkSignalToken: async (input) => {
      const result = await planeClient.issueWorkSignalToken(input);
      if (result.response.status === 404) {
        return null;
      }
      if (result.response.status === 402) {
        logWorkWarn(
          "work-signal",
          "Push is off: the monthly push-session limit is reached. The worker keeps polling for work until it restarts.",
          { code: await readErrorCode(result.response) },
        );
        return null;
      }
      if (result.error !== undefined) {
        throw new Error(
          `Work signal token request failed (HTTP ${String(result.response.status)})`,
        );
      }
      return result.data;
    },
    issueLogFeedWriteToken: async (input) => {
      const result = await planeClient.issueLogFeedWriteToken(input);
      if (result.response.status === 404 || result.response.status === 409) {
        return null;
      }
      if (result.error !== undefined) {
        throw new Error(
          `Log feed token request failed (HTTP ${String(result.response.status)})`,
        );
      }
      return result.data;
    },
  };
}
