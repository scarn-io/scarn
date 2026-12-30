import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { PROJECT_FILE_LIMITS } from "@scarn/core/files/project-file/contracts/project-file-limits";
import { searchProjectFiles } from "@scarn/core/files/search/application/search-project-files";
import {
  FILES_SEARCH_DEFAULT_LIMIT,
  FILES_SEARCH_MIN_QUERY_LENGTH,
  filesSearchScopeSchema,
} from "@scarn/core/files/search/contracts/files-search-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { responseSchemas } from "../response-schemas";
import { createAuthenticated } from "./authenticated";
import {
  decodeFilesSearchCursor,
  filesCursorQuerySchema,
  filesSearchPageResponse,
  filesSearchResponseSchema,
} from "./files-route-helpers";
import { stdErrors } from "./task-run-route-helpers";

const projectParamsSchema = z.object({
  projectId: uuidV7Schema,
});

const searchQuerySchema = z.object({
  q: z
    .string()
    .trim()
    .min(FILES_SEARCH_MIN_QUERY_LENGTH)
    .max(PROJECT_FILE_LIMITS.maxPathLength),
  scope: filesSearchScopeSchema.optional(),
  after: filesCursorQuerySchema,
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PROJECT_FILE_LIMITS.listPageSize)
    .optional(),
});

/**
 * Name and path search across a project's Files and its `/runs`. Separate
 * from the Files routes so content search can grow here.
 */
export const createProjectFilesSearchRoutes = (appContext: AppContext) => {
  const deps = {
    filesSearchRepo: appContext.filesSearchRepo,
    createUserAuthorizationService: appContext.createUserAuthorizationService,
    timeProvider: appContext.timeProvider,
  };

  return new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/files/search",
      {
        params: projectParamsSchema,
        query: searchQuerySchema,
        response: responseSchemas({
          200: filesSearchResponseSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "searchProjectFiles",
          tags: ["Project files"],
          description: `Finds project files and run outputs whose path contains \`q\` (at least ${String(FILES_SEARCH_MIN_QUERY_LENGTH)} characters after trimming), ignoring case; \`%\` and \`_\` match themselves. Also finds project files whose indexed text content holds every word of \`q\` as a word prefix: text files up to 1 MiB, their first 256 KiB, indexed within seconds of each write; run output content isn't searched. \`scope\` is \`all\` (default), \`files\` or \`runs\`. Project files whose path matches come first, by path, with \`match: { in: "path" }\`; then project files matched only on content, by path, with \`match: { in: "content", snippet }\`; then run outputs, newest first, matched on their path inside their run, each with \`runsPath\` (its full path under \`/runs\`, run start times in UTC), the display names of its folders (\`place\`) and the ids that address its folder in the run-outputs listing (\`location\`). Deleted outputs are left out; expired ones come back with \`expired: true\`. Returns at most \`limit\` (default ${String(FILES_SEARCH_DEFAULT_LIMIT)}, maximum ${String(PROJECT_FILE_LIMITS.listPageSize)}) hits. Pass a page's \`nextAfter\` back unchanged as \`after\` for the next page; it is null on the last page. A malformed \`after\` is 422 \`FILES_INVALID_CURSOR\`. Needs \`files:read\` on the project.`,
        },
      },
      async ({ params, query, auth }) => {
        const { after, ...rest } = searchQuerySchema.parse(query);
        return filesSearchPageResponse(
          await searchProjectFiles(
            { kind: "user", userAuthz: auth.userAuthz },
            {
              ...projectParamsSchema.parse(params),
              ...rest,
              after: decodeFilesSearchCursor(after),
            },
            deps,
          ),
        );
      },
    );
};
