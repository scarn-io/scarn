import { z } from "zod";
import { ScarnApiError, type ScarnApiErrorBody } from "../errors";
import type { ScarnClientOptions } from "../client";
import { createApiClient } from "../create-api-client";
import { Environments } from "../generated/sdk.gen";
import type {
  GetApiProjectsByProjectIdEnvironmentsByNameResponses,
  GetApiProjectsByProjectIdEnvironmentsResponses,
  PutApiProjectsByProjectIdEnvironmentsByNameData,
  PutApiProjectsByProjectIdEnvironmentsByNameResponses,
} from "../generated/types.gen";

type RequestOptions = {
  headers?: Record<string, unknown> | undefined;
};

export type EnvironmentSummary =
  GetApiProjectsByProjectIdEnvironmentsResponses[200][number];
export type EnvironmentDetail =
  GetApiProjectsByProjectIdEnvironmentsByNameResponses[200];
export type PublishEnvironmentContent =
  PutApiProjectsByProjectIdEnvironmentsByNameData["body"]["content"];
export type PublishEnvironmentResult =
  PutApiProjectsByProjectIdEnvironmentsByNameResponses[200];

const environmentContentIssueSchema = z.object({
  path: z.string(),
  message: z.string(),
});

/** One validation error the server reports for rejected environment content. */
export type EnvironmentContentIssue = z.infer<
  typeof environmentContentIssueSchema
>;

/**
 * Throws a `ScarnApiError` for a rejection; `issues` carries the per-path
 * validation errors of a `VALIDATION` rejection.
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
      issues: Array.isArray(body.errors)
        ? body.errors.flatMap((issue) => {
            const parsed = environmentContentIssueSchema.safeParse(issue);
            return parsed.success ? [parsed.data] : [];
          })
        : [],
    });
  }
  return result.data as T;
}

export type EnvironmentsClient = ReturnType<typeof buildEnvironmentsClient>;

export function createEnvironmentsClient(
  baseUrl: string,
  options?: ScarnClientOptions,
): EnvironmentsClient {
  const client = createApiClient(baseUrl, { fetch: options?.fetch });
  return buildEnvironmentsClient(new Environments({ client }));
}

const buildEnvironmentsClient = (environments: Environments) => ({
  listByProjectId: async (
    projectId: string,
    options?: RequestOptions,
  ): Promise<EnvironmentSummary[]> =>
    unwrap(
      await environments.listEnvironments({
        path: { projectId },
        headers: options?.headers,
      }),
    ),
  /** The latest version's content, or version `options.version` when given. */
  get: async (
    projectId: string,
    name: string,
    options?: RequestOptions & { version?: number },
  ): Promise<EnvironmentDetail> =>
    unwrap(
      await environments.getEnvironment({
        path: { projectId, name },
        ...(options?.version === undefined
          ? {}
          : { query: { version: options.version } }),
        headers: options?.headers,
      }),
    ),
  /**
   * Publishes `content` as the environment's next version, creating the
   * environment when the name is new or deleted. `published` is false when it
   * matched the latest version.
   */
  publish: async (
    projectId: string,
    name: string,
    content: PublishEnvironmentContent,
    options?: RequestOptions,
  ): Promise<PublishEnvironmentResult> =>
    unwrap(
      await environments.publishEnvironmentVersion({
        path: { projectId, name },
        body: { content },
        headers: options?.headers,
      }),
    ),
  delete: async (
    projectId: string,
    name: string,
    options?: RequestOptions,
  ): Promise<void> => {
    unwrap(
      await environments.deleteEnvironment({
        path: { projectId, name },
        headers: options?.headers,
      }),
    );
  },
});
