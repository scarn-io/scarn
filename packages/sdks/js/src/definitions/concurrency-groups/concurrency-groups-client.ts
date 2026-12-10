import type { ScarnClientOptions } from "../../client";
import { createApiClient } from "../../create-api-client";
import { ConcurrencyGroups } from "../../generated/sdk.gen";
import type {
  GetApiProjectsByProjectIdConcurrencyGroupsData,
  GetApiProjectsByProjectIdConcurrencyGroupsResponses,
  PutApiProjectsByProjectIdConcurrencyGroupsByKeyData,
  PutApiProjectsByProjectIdConcurrencyGroupsByKeyResponses,
} from "../../generated/types.gen";

type RequestOptions = {
  headers?: Record<string, unknown> | undefined;
};

export type ConcurrencyGroupSummary =
  GetApiProjectsByProjectIdConcurrencyGroupsResponses[200][number];
export type ConcurrencyGroupListKind = NonNullable<
  GetApiProjectsByProjectIdConcurrencyGroupsData["query"]
>["kind"];
export type UpsertConcurrencyGroupBody =
  PutApiProjectsByProjectIdConcurrencyGroupsByKeyData["body"];
export type UpsertConcurrencyGroupResult =
  PutApiProjectsByProjectIdConcurrencyGroupsByKeyResponses[200];

type ApiError = {
  title?: string;
  detail?: string;
  code?: string;
  status?: number;
};

/** Thrown when the API rejects a concurrency-group request. */
export class ConcurrencyGroupsApiError extends Error {
  readonly code: string | undefined;
  readonly status: number | undefined;

  constructor(error: ApiError) {
    super(error.detail ?? error.title ?? JSON.stringify(error));
    this.name = "ConcurrencyGroupsApiError";
    this.code = error.code;
    this.status = error.status;
  }
}

function unwrap<T>(result: { data?: T; error?: unknown }): T {
  if (result.error !== undefined) {
    throw new ConcurrencyGroupsApiError(result.error as ApiError);
  }
  return result.data as T;
}

export type ConcurrencyGroupsClient = ReturnType<
  typeof buildConcurrencyGroupsClient
>;

export function createConcurrencyGroupsClient(
  baseUrl: string,
  options?: ScarnClientOptions,
): ConcurrencyGroupsClient {
  const client = createApiClient(baseUrl, { fetch: options?.fetch });
  return buildConcurrencyGroupsClient(new ConcurrencyGroups({ client }));
}

const buildConcurrencyGroupsClient = (groups: ConcurrencyGroups) => ({
  /** Named groups by default; `kind: "all"` lists step and schedule groups too. */
  listByProjectId: async (
    projectId: string,
    options?: RequestOptions & { kind?: ConcurrencyGroupListKind },
  ): Promise<ConcurrencyGroupSummary[]> =>
    unwrap(
      await groups.listConcurrencyGroups({
        path: { projectId },
        ...(options?.kind === undefined
          ? {}
          : { query: { kind: options.kind } }),
        headers: options?.headers,
      }),
    ),
  /** Creates or fully replaces the named group `key`. */
  upsert: async (
    projectId: string,
    key: string,
    body: UpsertConcurrencyGroupBody,
    options?: RequestOptions,
  ): Promise<UpsertConcurrencyGroupResult> =>
    unwrap(
      await groups.upsertConcurrencyGroup({
        path: { projectId, key },
        body,
        headers: options?.headers,
      }),
    ),
  delete: async (
    projectId: string,
    key: string,
    options?: RequestOptions,
  ): Promise<void> => {
    unwrap(
      await groups.deleteConcurrencyGroup({
        path: { projectId, key },
        headers: options?.headers,
      }),
    );
  },
});
