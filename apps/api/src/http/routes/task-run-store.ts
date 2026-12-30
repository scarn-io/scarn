import { Elysia } from "elysia";
import type { AppContext } from "@scarn/core/lib/di";
import {
  applyTaskRunStoreWrites,
  getTaskRunStoreEntry,
  listTaskRunStoreEntries,
} from "@scarn/core/store/store-entry/application/task-run-store";
import {
  appliedStoreWritesSchema,
  storeEntryPageSchema,
  taskRunStoreApplyInputSchema,
  taskRunStoreEntrySchema,
  taskRunStoreGetInputSchema,
  taskRunStoreListInputSchema,
} from "@scarn/core/store/store-entry/contracts/store-entry-contracts";
import {
  STORE_MAX_WRITES_PER_APPLY,
  STORE_RUN_CALL_LIMIT,
} from "@scarn/core/store/store-entry/domain/store-entry";
import { STORE_LIST_PAGE_SIZE } from "@scarn/core/store/store-entry/contracts/store-entry-limits";
import { apiErrorResponseSchema } from "../../contracts";
import { responseSchemas } from "../response-schemas";
import { stdErrors, taskRunIdParamsSchema } from "./task-run-route-helpers";

const RUN_RULES = `Authorized by the run's claim token alone; no session. Every call first counts against the run's ${String(STORE_RUN_CALL_LIMIT)} store calls per attempt (429 \`STORE_RUN_CALL_LIMIT\` with \`meta.limit\` after that; a reclaimed run starts again from zero) and is refused with 409 \`TASK_OWNERSHIP_CONFLICT\` when the token no longer holds the run's live claim.`;
const GRANT_RULE =
  "Needs the step's `Features.store` grant on the namespace, else 422 `STORE_GRANT_MISSING`, and the user who claimed the run must hold the matching `store:read` / `store:write` on the project now (403 otherwise), checked on every call.";

/**
 * A running code step's `context.store` calls, relayed by its worker's step
 * bridge: read, list and apply writes to its project's store. The claim token
 * is the credential, so these take no session. Writes commit before the
 * response and stay if the run later fails. See
 * `docs/adr/0036-project-store.md`.
 */
export const createTaskRunStoreRoutes = (appContext: AppContext) => {
  const deps = {
    taskRunRepo: appContext.taskRunRepo,
    storeEntryRepo: appContext.storeEntryRepo,
    projectRepo: appContext.projectRepo,
    usageMeterRepo: appContext.usageMeterRepo,
    createUserAuthorizationService: appContext.createUserAuthorizationService,
    timeProvider: appContext.timeProvider,
  };

  return new Elysia()
    .post(
      "/task-runs/:taskRunId/store-get",
      {
        params: taskRunIdParamsSchema,
        body: taskRunStoreGetInputSchema,
        response: responseSchemas({
          200: taskRunStoreEntrySchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getTaskRunStoreEntry",
          tags: ["TaskRuns"],
          description: `Reads one entry of the running task run's project store for its code step: \`entry\` is the value with its \`version\`, size, expiry and last writer, or null when the key is missing or expired. ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) =>
        await getTaskRunStoreEntry(
          taskRunIdParamsSchema.parse(params).taskRunId,
          taskRunStoreGetInputSchema.parse(body),
          deps,
        ),
    )
    .post(
      "/task-runs/:taskRunId/store-list",
      {
        params: taskRunIdParamsSchema,
        body: taskRunStoreListInputSchema,
        response: responseSchemas({
          200: storeEntryPageSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listTaskRunStoreEntries",
          tags: ["TaskRuns"],
          description: `Lists one namespace's live entries of the running task run's project store for its code step, in byte order of key. \`prefix\` keeps keys that start with it; \`after\` starts after that key. Returns at most \`limit\` (default and maximum ${String(STORE_LIST_PAGE_SIZE)}) entries and \`nextAfter\`, null on the last page. ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) =>
        await listTaskRunStoreEntries(
          taskRunIdParamsSchema.parse(params).taskRunId,
          taskRunStoreListInputSchema.parse(body),
          deps,
        ),
    )
    .post(
      "/task-runs/:taskRunId/store-apply",
      {
        params: taskRunIdParamsSchema,
        body: taskRunStoreApplyInputSchema,
        response: responseSchemas({
          200: appliedStoreWritesSchema,
          402: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "applyTaskRunStoreWrites",
          tags: ["TaskRuns"],
          description: `Applies the running task run's code step's sets and deletes to one namespace of its project store, all or nothing, committed before the response and kept if the run later fails; each write is recorded as the run and the user who claimed it. Each write takes its own \`ifVersion\` (\`0\`: only if the key doesn't exist; otherwise only if still at that version) and a set its \`ttlSeconds\`. At most ${String(STORE_MAX_WRITES_PER_APPLY)} writes per call. A refusal writes nothing and lists each failing key in \`failures: [{ key, code }]\`: 409 when all are \`STORE_VERSION_CONFLICT\`, else 422. Past the project's entry cap it fails with 409 \`STORE_PROJECT_FULL\`, past the org's storage cap with 402 \`USAGE_LIMIT_EXCEEDED_STORAGE\`, both with \`meta: { current, limit }\`. Needs the step's \`write\` grant on the namespace. ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) =>
        await applyTaskRunStoreWrites(
          taskRunIdParamsSchema.parse(params).taskRunId,
          taskRunStoreApplyInputSchema.parse(body),
          deps,
        ),
    );
};
