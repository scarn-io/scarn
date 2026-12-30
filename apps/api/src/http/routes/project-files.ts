import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { createFileUpload } from "@scarn/core/files/project-file/application/create-file-upload";
import { deleteProjectFiles } from "@scarn/core/files/project-file/application/delete-project-files";
import {
  getProjectFile,
  getProjectFileDownloadUrl,
} from "@scarn/core/files/project-file/application/get-project-file";
import { getProjectFilesUsage } from "@scarn/core/files/project-file/application/get-project-files-usage";
import { listProjectFiles } from "@scarn/core/files/project-file/application/list-project-files";
import { moveProjectFiles } from "@scarn/core/files/project-file/application/move-project-files";
import { recordFileUpload } from "@scarn/core/files/project-file/application/record-file-upload";
import { saveRunOutputToFiles } from "@scarn/core/files/project-file/application/save-run-output-to-files";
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
  projectFilesUsageSchema,
  recordFileUploadInputSchema,
  saveRunOutputToFilesBodySchema,
  savedRunOutputSchema,
} from "@scarn/core/files/project-file/contracts/project-file-contracts";
import type { FilesActor } from "@scarn/core/files/project-file/domain/files-actor";
import { PROJECT_FILE_LIMITS } from "@scarn/core/files/project-file/contracts/project-file-limits";
import { listRunOutputs } from "@scarn/core/files/run-outputs/application/list-run-outputs";
import {
  RUN_OUTPUTS_OTHER,
  runOutputsSortSchema,
} from "@scarn/core/files/run-outputs/contracts/run-outputs-contracts";
import { artifactKindSchema } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { apiErrorResponseSchema } from "../../contracts";
import { responseSchemas } from "../response-schemas";
import { createAuthenticated } from "./authenticated";
import {
  decodeProjectFilesCursor,
  decodeRunOutputsCursor,
  filesCursorQuerySchema,
  projectFolderPageResponse,
  projectFolderResponseSchema,
  runOutputsPageResponse,
  runOutputsResponseSchema,
} from "./files-route-helpers";
import { stdErrors } from "./task-run-route-helpers";

const projectParamsSchema = z.object({
  projectId: uuidV7Schema,
});

const uploadParamsSchema = projectParamsSchema.extend({
  uploadId: uuidV7Schema,
});

const pathQueryValueSchema = z.string().max(PROJECT_FILE_LIMITS.maxPathLength);

const limitQuerySchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(PROJECT_FILE_LIMITS.listPageSize)
  .optional();

const listProjectFilesQuerySchema = z.object({
  folder: pathQueryValueSchema.optional(),
  after: filesCursorQuerySchema,
  limit: limitQuerySchema,
  sort: projectFileListSortSchema.optional(),
  q: z.string().max(PROJECT_FILE_LIMITS.maxPathLength).optional(),
  kind: artifactKindSchema.optional(),
});

const fileQuerySchema = z.object({
  path: pathQueryValueSchema.optional(),
  id: uuidV7Schema.optional(),
});

const listRunOutputsQuerySchema = z.object({
  pipelineGraphId: z
    .union([uuidV7Schema, z.literal(RUN_OUTPUTS_OTHER)])
    .optional(),
  pipelineRunId: uuidV7Schema.optional(),
  nodeKey: z.string().max(PROJECT_FILE_LIMITS.maxPathLength).optional(),
  taskId: uuidV7Schema.optional(),
  taskRunId: uuidV7Schema.optional(),
  folder: pathQueryValueSchema.optional(),
  after: filesCursorQuerySchema,
  limit: limitQuerySchema,
  sort: runOutputsSortSchema.optional(),
});

const createFileUploadBodySchema = createFileUploadInputSchema.omit({
  projectId: true,
});
const recordFileUploadBodySchema = recordFileUploadInputSchema.pick({
  sizeBytes: true,
});
const moveProjectFilesBodySchema = moveProjectFilesInputSchema.omit({
  projectId: true,
});
const deleteProjectFilesBodySchema = deleteProjectFilesInputSchema.omit({
  projectId: true,
});

const userActor = (userAuthz: UserAuthorizationService): FilesActor => ({
  kind: "user",
  userAuthz,
});

const PATH_RULE = `A path starts with \`/\`, is at most ${String(PROJECT_FILE_LIMITS.maxPathLength)} characters, does not end with \`/\`, and its segments use only A-Z, a-z, 0-9, \`.\`, \`_\`, \`-\` and inner spaces, and are not \`.\` or \`..\` (else 422 \`FILES_INVALID_PATH\`). \`/runs\` holds run outputs and is read-only (422 \`FILES_RESERVED_PATH\`).`;
const IF_REVISION_RULE =
  "`ifRevision` makes the write conditional: `0` means only if no file is at the path, any other number only if the file is still at that revision; a mismatch fails with 409 `FILES_REVISION_CONFLICT`.";
const CURSOR_RULE =
  "Pass a page's `nextAfter` back unchanged as `after` for the next page; it is null on the last page. A malformed `after` is 422 `FILES_INVALID_CURSOR`.";
const CAP_REFUSALS =
  "A write that would take the project past its plan's file cap fails with 409 `FILES_PROJECT_FULL` and `meta: { current, limit }` in files; one that would grow the org's stored bytes past its plan's storage cap fails with 402 `USAGE_LIMIT_EXCEEDED_STORAGE`.";

/**
 * A project's Files, managed by people: list a folder, read a file and its
 * download URL, write through a presigned upload, save a run output, move,
 * delete, read usage, and browse run outputs under `/runs`. Reads need `files:read`, writes
 * `files:write`. Paths travel in query strings and bodies, so slashes need
 * no escaping. See `docs/adr/0037-project-files.md`.
 */
export const createProjectFilesRoutes = (appContext: AppContext) => {
  const deps = {
    projectFileRepo: appContext.projectFileRepo,
    projectFileUploadRepo: appContext.projectFileUploadRepo,
    artifactRepo: appContext.artifactRepo,
    artifactBundleRepo: appContext.artifactBundleRepo,
    runOutputsRepo: appContext.runOutputsRepo,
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
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/files",
      {
        params: projectParamsSchema,
        query: listProjectFilesQuerySchema,
        response: responseSchemas({
          200: projectFolderResponseSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listProjectFiles",
          tags: ["Project files"],
          description: `Lists one page of \`folder\` (default \`/\`): its subfolders first, with their file count and bytes, then its files, sorted by \`name\` (default) or by \`modified\`, newest first. \`q\` keeps entries whose name contains it, ignoring case; \`kind\` keeps files of that kind and drops folders. Returns at most \`limit\` (default and maximum ${String(PROJECT_FILE_LIMITS.listPageSize)}) entries. ${CURSOR_RULE} Needs \`files:read\` on the project.`,
        },
      },
      async ({ params, query, auth }) => {
        const { after, ...rest } = listProjectFilesQuerySchema.parse(query);
        return projectFolderPageResponse(
          await listProjectFiles(
            userActor(auth.userAuthz),
            {
              ...projectParamsSchema.parse(params),
              ...rest,
              after: decodeProjectFilesCursor(after),
            },
            deps,
          ),
        );
      },
    )
    .get(
      "/projects/:projectId/files/item",
      {
        params: projectParamsSchema,
        query: fileQuerySchema,
        response: responseSchemas({
          200: projectFileSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getProjectFile",
          tags: ["Project files"],
          description:
            "Reads one file's metadata by `path` or by `id` (exactly one): its `revision`, size, content type, kind and who wrote it last. A missing file is 404 `FILES_NOT_FOUND`. Needs `files:read` on the project.",
        },
      },
      async ({ params, query, auth }) =>
        await getProjectFile(
          userActor(auth.userAuthz),
          {
            ...projectParamsSchema.parse(params),
            ...fileQuerySchema.parse(query),
          },
          deps,
        ),
    )
    .get(
      "/projects/:projectId/files/download-url",
      {
        params: projectParamsSchema,
        query: fileQuerySchema,
        response: responseSchemas({
          200: projectFileDownloadUrlSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getProjectFileDownloadUrl",
          tags: ["Project files"],
          description:
            "Returns a file, by `path` or by `id` (exactly one), with a short-lived presigned GET `url` for its bytes. A missing file is 404 `FILES_NOT_FOUND`. Needs `files:read` on the project.",
        },
      },
      async ({ params, query, auth }) =>
        await getProjectFileDownloadUrl(
          userActor(auth.userAuthz),
          {
            ...projectParamsSchema.parse(params),
            ...fileQuerySchema.parse(query),
          },
          deps,
        ),
    )
    .post(
      "/projects/:projectId/files/uploads",
      {
        params: projectParamsSchema,
        body: createFileUploadBodySchema,
        response: responseSchemas({
          200: fileUploadSchema,
          402: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          413: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "createProjectFileUpload",
          tags: ["Project files"],
          description: `Starts writing the file at \`path\`: returns an \`uploadId\` and a presigned \`uploadUrl\` to PUT exactly \`sizeBytes\` bytes to. Nothing changes until the upload is recorded. A file is at most ${String(PROJECT_FILE_LIMITS.maxFileSizeBytes)} bytes (else 413 \`FILES_FILE_TOO_LARGE\`). ${IF_REVISION_RULE} ${CAP_REFUSALS} ${PATH_RULE} Needs \`files:write\` on the project.`,
        },
      },
      async ({ params, body, auth }) =>
        await createFileUpload(
          userActor(auth.userAuthz),
          { ...projectParamsSchema.parse(params), ...body },
          deps,
        ),
    )
    .post(
      "/projects/:projectId/files/uploads/:uploadId/record",
      {
        params: uploadParamsSchema,
        body: recordFileUploadBodySchema,
        response: responseSchemas({
          200: projectFileSchema,
          402: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "recordProjectFileUpload",
          tags: ["Project files"],
          description: `Finishes an upload after its bytes were PUT to the \`uploadUrl\`: points the file at them, committed before the response, and returns the file with its new \`revision\`. The uploaded object must be \`sizeBytes\` bytes (else 422 \`FILES_SIZE_MISMATCH\`). An unknown, expired or already recorded upload is 404 \`FILES_UPLOAD_NOT_FOUND\`. The upload's \`ifRevision\` and the caps are checked again. ${CAP_REFUSALS} Needs \`files:write\` on the project.`,
        },
      },
      async ({ params, body, auth }) =>
        await recordFileUpload(
          userActor(auth.userAuthz),
          { ...uploadParamsSchema.parse(params), ...body },
          deps,
        ),
    )
    .post(
      "/projects/:projectId/files/moves",
      {
        params: projectParamsSchema,
        body: moveProjectFilesBodySchema,
        response: responseSchemas({
          200: movedProjectFilesSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "moveProjectFiles",
          tags: ["Project files"],
          description: `Moves or renames the file or folder at \`from\` to \`to\`, with everything under it, all or nothing. Ids, bytes and last modified stay. Never replaces a file (409 \`FILES_ALREADY_EXISTS\`); nothing at \`from\` is 404 \`FILES_NOT_FOUND\`; a move takes at most ${String(PROJECT_FILE_LIMITS.maxFilesPerMove)} files (else 422 \`FILES_MOVE_TOO_LARGE\`). ${PATH_RULE} Needs \`files:write\` on the project.`,
        },
      },
      async ({ params, body, auth }) =>
        await moveProjectFiles(
          userActor(auth.userAuthz),
          { ...projectParamsSchema.parse(params), ...body },
          deps,
        ),
    )
    .post(
      "/projects/:projectId/files/deletes",
      {
        params: projectParamsSchema,
        body: deleteProjectFilesBodySchema,
        response: responseSchemas({
          200: deletedProjectFilesSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "deleteProjectFiles",
          tags: ["Project files"],
          description: `Deletes the files at \`paths\` (at most ${String(PROJECT_FILE_LIMITS.listPageSize)}) in one transaction, committed before the response, and returns the paths that held a file and the bytes freed. Paths without a file are skipped. With one path, \`ifRevision\` must match its file's revision (else 409 \`FILES_REVISION_CONFLICT\`, and nothing is deleted). ${PATH_RULE} Needs \`files:write\` on the project.`,
        },
      },
      async ({ params, body, auth }) =>
        await deleteProjectFiles(
          userActor(auth.userAuthz),
          { ...projectParamsSchema.parse(params), ...body },
          deps,
        ),
    )
    .post(
      "/projects/:projectId/files/saves",
      {
        params: projectParamsSchema,
        body: saveRunOutputToFilesBodySchema,
        response: responseSchemas({
          200: savedRunOutputSchema,
          402: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          409: apiErrorResponseSchema,
          410: apiErrorResponseSchema,
          413: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "saveRunOutputToFiles",
          tags: ["Project files"],
          description: `Save to Files: copies a run output into the project's Files, so the copy outlives the output's retention. Pass exactly one of \`artifactId\` and \`bundleId\`. For an artifact, \`destination\` is the file path, or a folder ending in \`/\` to keep the artifact's file name; for a bundle, it is the folder its files are copied under, keeping their paths. Each file records the caller and the output's Task run (\`updatedByTaskRunId\`). All or nothing: every destination and cap is checked first, and when anything fails no file changes. An existing file is replaced unless \`ifRevision\` says otherwise; ${IF_REVISION_RULE} A bundle only takes \`ifRevision: 0\`. An expired output is 410 \`FILES_SOURCE_EXPIRED\`; a bundle that isn't ready is 409 \`FILES_SOURCE_NOT_READY\`; a deleted output or one of another project is 404. ${CAP_REFUSALS} ${PATH_RULE} Needs \`files:read\` and \`files:write\` on the project.`,
        },
      },
      async ({ params, body, auth }) =>
        await saveRunOutputToFiles(
          { kind: "user", userAuthz: auth.userAuthz },
          { ...projectParamsSchema.parse(params), ...body },
          deps,
        ),
    )
    .get(
      "/projects/:projectId/files/usage",
      {
        params: projectParamsSchema,
        response: responseSchemas({
          200: projectFilesUsageSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getProjectFilesUsage",
          tags: ["Project files"],
          description:
            "Returns the project's `files` and `bytes`, and `limits`: `maxFiles`, the plan's file cap per project, `maxFileSizeBytes`, the size limit of one file, and `maxStorageBytes`, the org's storage cap, which files share with artifacts, logs, sessions and the store. A cap is `null` when the plan has none. Needs `files:read` on the project.",
        },
      },
      async ({ params, auth }) =>
        await getProjectFilesUsage(
          userActor(auth.userAuthz),
          projectParamsSchema.parse(params),
          deps,
        ),
    )
    .get(
      "/projects/:projectId/run-outputs",
      {
        params: projectParamsSchema,
        query: listRunOutputsQuerySchema,
        response: responseSchemas({
          200: runOutputsResponseSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listProjectRunOutputs",
          tags: ["Project files"],
          description: `Lists one level of \`/runs\`, the outputs Task runs wrote. With no ids, the pipelines, plus \`other\` for Tasks run outside a pipeline run. With \`pipelineGraphId\`, its runs; add \`pipelineRunId\` for the run's steps, and \`nodeKey\` for the step's outputs at \`folder\` (default \`/\`). With \`pipelineGraphId=${RUN_OUTPUTS_OTHER}\`, the Tasks; add \`taskId\` for its runs, and \`taskRunId\` for the run's outputs at \`folder\`. Folders come before outputs, then by \`name\` (default) or \`modified\`, newest first. Returns at most \`limit\` (default and maximum ${String(PROJECT_FILE_LIMITS.listPageSize)}) entries. ${CURSOR_RULE} Needs \`files:read\` on the project.`,
        },
      },
      async ({ params, query, auth }) => {
        const { after, ...rest } = listRunOutputsQuerySchema.parse(query);
        return runOutputsPageResponse(
          await listRunOutputs(
            userActor(auth.userAuthz),
            {
              ...projectParamsSchema.parse(params),
              ...rest,
              after: decodeRunOutputsCursor(after),
            },
            deps,
          ),
        );
      },
    );
};
