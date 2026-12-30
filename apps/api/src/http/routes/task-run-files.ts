import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import {
  createTaskRunFileUpload,
  deleteTaskRunFiles,
  getTaskRunFile,
  getTaskRunFileDownloadUrl,
  getTaskRunOutputDownloadUrl,
  listTaskRunFiles,
  moveTaskRunFiles,
  recordTaskRunFileUpload,
} from "@scarn/core/files/project-file/application/task-run-files";
import {
  createFileUploadInputSchema,
  deleteProjectFilesInputSchema,
  deletedProjectFilesSchema,
  fileUploadSchema,
  moveProjectFilesInputSchema,
  movedProjectFilesSchema,
  projectFileDownloadUrlSchema,
  projectFileListSortSchema,
  projectFileSchema,
  recordFileUploadInputSchema,
  taskRunFilesCallSchema,
  taskRunOutputDownloadUrlSchema,
  taskRunOutputInputSchema,
} from "@scarn/core/files/project-file/contracts/project-file-contracts";
import { PROJECT_FILE_LIMITS } from "@scarn/core/files/project-file/contracts/project-file-limits";
import { artifactKindSchema } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { responseSchemas } from "../response-schemas";
import {
  decodeProjectFilesCursor,
  filesCursorQuerySchema,
  projectFolderPageResponse,
  projectFolderResponseSchema,
} from "./files-route-helpers";
import { stdErrors, taskRunIdParamsSchema } from "./task-run-route-helpers";

const uploadParamsSchema = taskRunIdParamsSchema.extend({
  uploadId: uuidV7Schema,
});

const pathSchema = z.string().max(PROJECT_FILE_LIMITS.maxPathLength);

const listBodySchema = taskRunFilesCallSchema.extend({
  folder: pathSchema.optional(),
  after: filesCursorQuerySchema,
  limit: z
    .number()
    .int()
    .min(1)
    .max(PROJECT_FILE_LIMITS.listPageSize)
    .optional(),
  sort: projectFileListSortSchema.optional(),
  q: z.string().max(PROJECT_FILE_LIMITS.maxPathLength).optional(),
  kind: artifactKindSchema.optional(),
});

const fileBodySchema = taskRunFilesCallSchema.extend({
  path: pathSchema.optional(),
  id: uuidV7Schema.optional(),
});

const createUploadBodySchema = createFileUploadInputSchema
  .omit({ projectId: true })
  .extend(taskRunFilesCallSchema.shape);
const recordUploadBodySchema = recordFileUploadInputSchema
  .pick({ sizeBytes: true })
  .extend(taskRunFilesCallSchema.shape);
const moveBodySchema = moveProjectFilesInputSchema
  .omit({ projectId: true })
  .extend(taskRunFilesCallSchema.shape);
const deleteBodySchema = deleteProjectFilesInputSchema
  .omit({ projectId: true })
  .extend(taskRunFilesCallSchema.shape);

const RUN_RULES = `Authorized by the run's claim token alone; no session. Works on the run's own project. Every call first counts against the run's ${String(PROJECT_FILE_LIMITS.maxCallsPerTaskRun)} Files calls per attempt (429 \`FILES_RUN_CALL_LIMIT\` with \`meta.limit\` after that; a reclaimed run starts again from zero) and is refused with 409 \`TASK_OWNERSHIP_CONFLICT\` when the token no longer holds the run's live claim.`;
const GRANT_RULE =
  "Needs a `files` grant of the step's Task covering the path (a grant on a folder covers it and everything under it), else 422 `FILES_GRANT_MISSING`, and the user who claimed the run must hold the matching `files:read` / `files:write` on the project now (403 otherwise), checked on every call.";
const PATH_RULE =
  "A path starts with `/` and does not end with `/` (else 422 `FILES_INVALID_PATH`); `/runs` is read-only (422 `FILES_RESERVED_PATH`).";

/**
 * A running step's Files calls, relayed by its worker or made by its agent's
 * tools: list, stat, read, write through a presigned upload, move and delete
 * in its project's Files, and read its own pipeline run's outputs. The claim
 * token is the credential, so these take no session. Writes commit before
 * the response and stay if the run later fails. See
 * `docs/adr/0037-project-files.md`.
 */
export const createTaskRunFilesRoutes = (appContext: AppContext) => {
  const deps = {
    taskRunRepo: appContext.taskRunRepo,
    artifactRepo: appContext.artifactRepo,
    projectFileRepo: appContext.projectFileRepo,
    projectFileUploadRepo: appContext.projectFileUploadRepo,
    projectRepo: appContext.projectRepo,
    usageMeterRepo: appContext.usageMeterRepo,
    objectStore: appContext.objectStore,
    domainEventDispatcher: appContext.domainEventDispatcher,
    createUserAuthorizationService: appContext.createUserAuthorizationService,
    timeProvider: appContext.timeProvider,
    logger: appContext.logger,
  };

  return new Elysia()
    .onAfterHandle(() => {
      appContext.outbox.kickAfterCommit();
    })
    .post(
      "/task-runs/:taskRunId/files-list",
      {
        params: taskRunIdParamsSchema,
        body: listBodySchema,
        response: responseSchemas({
          200: projectFolderResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listTaskRunFiles",
          tags: ["TaskRuns"],
          description: `Lists one page of \`folder\` (default \`/\`) of the running task run's project Files: subfolders first, then files, by \`name\` (default) or \`modified\`. \`q\` keeps names containing it, ignoring case; \`kind\` keeps files of that kind. Returns at most \`limit\` (default and maximum ${String(PROJECT_FILE_LIMITS.listPageSize)}) entries and \`nextAfter\`, an opaque cursor to pass back as \`after\`, null on the last page (a malformed one is 422 \`FILES_INVALID_CURSOR\`). Needs a \`read\` grant covering the folder. ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) => {
        const { after, ...rest } = listBodySchema.parse(body);
        return projectFolderPageResponse(
          await listTaskRunFiles(
            taskRunIdParamsSchema.parse(params).taskRunId,
            { ...rest, after: decodeProjectFilesCursor(after) },
            deps,
          ),
        );
      },
    )
    .post(
      "/task-runs/:taskRunId/files-stat",
      {
        params: taskRunIdParamsSchema,
        body: fileBodySchema,
        response: responseSchemas({
          200: projectFileSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getTaskRunFile",
          tags: ["TaskRuns"],
          description: `Reads one file's metadata, by \`path\` or by \`id\` (exactly one), from the running task run's project Files: its \`revision\`, size, content type, kind and last writer. A missing file is 404 \`FILES_NOT_FOUND\`. Needs a \`read\` grant covering the path. ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) =>
        await getTaskRunFile(
          taskRunIdParamsSchema.parse(params).taskRunId,
          fileBodySchema.parse(body),
          deps,
        ),
    )
    .post(
      "/task-runs/:taskRunId/files-download-url",
      {
        params: taskRunIdParamsSchema,
        body: fileBodySchema,
        response: responseSchemas({
          200: projectFileDownloadUrlSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getTaskRunFileDownloadUrl",
          tags: ["TaskRuns"],
          description: `Returns a file of the running task run's project Files, by \`path\` or by \`id\` (exactly one), with a short-lived presigned GET \`url\` for its bytes. A missing file is 404 \`FILES_NOT_FOUND\`. Needs a \`read\` grant covering the path. ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) =>
        await getTaskRunFileDownloadUrl(
          taskRunIdParamsSchema.parse(params).taskRunId,
          fileBodySchema.parse(body),
          deps,
        ),
    )
    .post(
      "/task-runs/:taskRunId/files-uploads",
      {
        params: taskRunIdParamsSchema,
        body: createUploadBodySchema,
        response: responseSchemas({
          200: fileUploadSchema,
          402: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          413: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "createTaskRunFileUpload",
          tags: ["TaskRuns"],
          description: `Starts writing the file at \`path\` in the running task run's project Files: returns an \`uploadId\` and a presigned \`uploadUrl\` to PUT exactly \`sizeBytes\` bytes to; nothing changes until the upload is recorded. A file is at most ${String(PROJECT_FILE_LIMITS.maxFileSizeBytes)} bytes (else 413 \`FILES_FILE_TOO_LARGE\`). Needs a \`write\` grant covering the path; without \`overwrite: true\` on it the write only creates (409 \`FILES_ALREADY_EXISTS\`). \`ifRevision\` makes the write conditional (409 \`FILES_REVISION_CONFLICT\`). Past the project's file cap it fails with 409 \`FILES_PROJECT_FULL\`, past the org's storage cap with 402 \`USAGE_LIMIT_EXCEEDED_STORAGE\`. ${PATH_RULE} ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) =>
        await createTaskRunFileUpload(
          taskRunIdParamsSchema.parse(params).taskRunId,
          createUploadBodySchema.parse(body),
          deps,
        ),
    )
    .post(
      "/task-runs/:taskRunId/files-uploads/:uploadId/record",
      {
        params: uploadParamsSchema,
        body: recordUploadBodySchema,
        response: responseSchemas({
          200: projectFileSchema,
          402: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "recordTaskRunFileUpload",
          tags: ["TaskRuns"],
          description: `Finishes an upload the running task run started, after its bytes were PUT to the \`uploadUrl\`: points the file at them, committed before the response and kept if the run later fails, recorded as the run and the user who claimed it. The object must be \`sizeBytes\` bytes (else 422 \`FILES_SIZE_MISMATCH\`); an unknown, expired or already recorded upload is 404 \`FILES_UPLOAD_NOT_FOUND\`. The grant, \`ifRevision\` and caps are checked again. ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) => {
        const { taskRunId, uploadId } = uploadParamsSchema.parse(params);
        return await recordTaskRunFileUpload(
          taskRunId,
          { ...recordUploadBodySchema.parse(body), uploadId },
          deps,
        );
      },
    )
    .post(
      "/task-runs/:taskRunId/files-moves",
      {
        params: taskRunIdParamsSchema,
        body: moveBodySchema,
        response: responseSchemas({
          200: movedProjectFilesSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "moveTaskRunFiles",
          tags: ["TaskRuns"],
          description: `Moves or renames the file or folder at \`from\` to \`to\` in the running task run's project Files, with everything under it, all or nothing. Never replaces a file (409 \`FILES_ALREADY_EXISTS\`); nothing at \`from\` is 404 \`FILES_NOT_FOUND\`; at most ${String(PROJECT_FILE_LIMITS.maxFilesPerMove)} files (else 422 \`FILES_MOVE_TOO_LARGE\`). Needs \`write\` grants covering both paths. ${PATH_RULE} ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) =>
        await moveTaskRunFiles(
          taskRunIdParamsSchema.parse(params).taskRunId,
          moveBodySchema.parse(body),
          deps,
        ),
    )
    .post(
      "/task-runs/:taskRunId/files-deletes",
      {
        params: taskRunIdParamsSchema,
        body: deleteBodySchema,
        response: responseSchemas({
          200: deletedProjectFilesSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "deleteTaskRunFiles",
          tags: ["TaskRuns"],
          description: `Deletes the files at \`paths\` (at most ${String(PROJECT_FILE_LIMITS.listPageSize)}) in the running task run's project Files in one transaction, and returns the paths that held a file and the bytes freed; paths without a file are skipped. With one path, \`ifRevision\` must match (else 409 \`FILES_REVISION_CONFLICT\`). Needs \`delete\` grants covering every path. ${PATH_RULE} ${GRANT_RULE} ${RUN_RULES}`,
        },
      },
      async ({ params, body }) =>
        await deleteTaskRunFiles(
          taskRunIdParamsSchema.parse(params).taskRunId,
          deleteBodySchema.parse(body),
          deps,
        ),
    )
    .post(
      "/task-runs/:taskRunId/files-run-output-download-url",
      {
        params: taskRunIdParamsSchema,
        body: taskRunOutputInputSchema,
        response: responseSchemas({
          200: taskRunOutputDownloadUrlSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          410: apiErrorResponseSchema,
          429: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getTaskRunOutputDownloadUrl",
          tags: ["TaskRuns"],
          description: `Returns one output of the running task run's own pipeline run (any step's artifact in it, or the run's own outside a pipeline run) with a short-lived presigned GET \`url\`. Needs no files grant, only the claiming user's \`files:read\` on the project. Any other artifact, or a deleted one, is 404 \`ARTIFACT_NOT_FOUND\`; one whose bytes aged out is 410 \`ARTIFACT_EXPIRED\`. ${RUN_RULES}`,
        },
      },
      async ({ params, body }) =>
        await getTaskRunOutputDownloadUrl(
          taskRunIdParamsSchema.parse(params).taskRunId,
          taskRunOutputInputSchema.parse(body),
          deps,
        ),
    );
};
