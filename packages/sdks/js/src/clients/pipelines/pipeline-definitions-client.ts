import { z } from "zod";
import { ScarnApiError, type ScarnApiErrorBody } from "../../errors";
import type { ScarnClientOptions } from "../../client";
import { createApiClient } from "../../create-api-client";
import { PipelineDefinitions } from "../../generated/sdk.gen";
import type {
  PipelineDocument,
  PostApiPipelineDefinitionsByPipelineDefinitionIdVersionsResponses,
  PostApiPipelineDefinitionsResponses,
} from "../../generated/types.gen";

/** The git commit and branch a push was made from, sent with the request body. */
type PushGit = { gitCommit?: string; gitBranch?: string };

type RequestOptions = {
  headers?: Record<string, unknown> | undefined;
};

export type PipelineDefinitionRecord = PostApiPipelineDefinitionsResponses[200];
export type PublishPipelineVersionResult =
  PostApiPipelineDefinitionsByPipelineDefinitionIdVersionsResponses[200];

const pipelineDocumentIssueSchema = z.object({
  code: z.string(),
  path: z.string(),
  message: z.string(),
  hint: z.string().optional(),
});

/** One validation error the server reports for a rejected pipeline document. */
export type PipelineDocumentIssue = z.infer<typeof pipelineDocumentIssueSchema>;

function documentIssuesOf(
  meta: { readonly [key: string]: unknown } | undefined,
): PipelineDocumentIssue[] {
  const errors = meta?.["errors"];
  if (!Array.isArray(errors)) return [];
  return errors.flatMap((error) => {
    const parsed = pipelineDocumentIssueSchema.safeParse(error);
    return parsed.success ? [parsed.data] : [];
  });
}

/**
 * Throws a `ScarnApiError` for a rejection; `issues` carries the per-path
 * validation errors of a `PIPELINE_DOCUMENT_INVALID` rejection.
 */
function unwrap<T>(result: {
  data?: T;
  error?: unknown;
  response?: Response;
}): T {
  if (result.error !== undefined) {
    const body = result.error as ScarnApiErrorBody;
    throw new ScarnApiError({
      body,
      status: result.response?.status,
      issues: documentIssuesOf(body.meta),
    });
  }
  return result.data as T;
}

export function createPipelineDefinitionsClient(
  baseUrl: string,
  options?: ScarnClientOptions,
): ReturnType<typeof buildPipelineDefinitionsClient> {
  const client = createApiClient(baseUrl, { fetch: options?.fetch });
  return buildPipelineDefinitionsClient(new PipelineDefinitions({ client }));
}

const buildPipelineDefinitionsClient = (
  pipelineDefinitions: PipelineDefinitions,
) => ({
  listByProjectId: async (projectId: string, options?: RequestOptions) =>
    unwrap(
      await pipelineDefinitions.listPipelineDefinitions({
        path: { projectId },
        headers: options?.headers,
      }),
    ),
  get: async (pipelineDefinitionId: string, options?: RequestOptions) =>
    unwrap(
      await pipelineDefinitions.getPipelineDefinition({
        path: { pipelineDefinitionId },
        headers: options?.headers,
      }),
    ),
  /**
   * Creates a pipeline; `document`, when given, is published as version 1.
   * Documents are sent as read: the server checks them.
   */
  create: async (
    input: {
      projectId: string;
      key: string;
      name: string;
      document?: Record<string, unknown>;
    },
    options?: RequestOptions & { git?: PushGit | undefined },
  ) =>
    unwrap(
      await pipelineDefinitions.createPipelineDefinition({
        body: {
          ...input,
          document: input.document as PipelineDocument | undefined,
          ...options?.git,
        },
        headers: options?.headers,
      }),
    ),
  /**
   * Publishes `document` as the pipeline's next version, which becomes the
   * active one. `published` is false when it matched the latest version.
   */
  publishVersion: async (
    pipelineDefinitionId: string,
    document: Record<string, unknown>,
    options?: RequestOptions & { git?: PushGit | undefined },
  ) =>
    unwrap(
      await pipelineDefinitions.publishPipelineDefinitionVersion({
        path: { pipelineDefinitionId },
        body: { document: document as PipelineDocument, ...options?.git },
        headers: options?.headers,
      }),
    ),
  activateVersion: async (
    pipelineDefinitionId: string,
    version: number,
    options?: RequestOptions,
  ) =>
    unwrap(
      await pipelineDefinitions.activatePipelineDefinitionVersion({
        path: { pipelineDefinitionId, version },
        headers: options?.headers,
      }),
    ),
  listVersions: async (
    pipelineDefinitionId: string,
    options?: RequestOptions,
  ) =>
    unwrap(
      await pipelineDefinitions.listPipelineDefinitionVersions({
        path: { pipelineDefinitionId },
        headers: options?.headers,
      }),
    ),
  getVersion: async (
    pipelineDefinitionId: string,
    version: number,
    options?: RequestOptions,
  ) =>
    unwrap(
      await pipelineDefinitions.getPipelineDefinitionVersion({
        path: { pipelineDefinitionId, version },
        headers: options?.headers,
      }),
    ),
});
