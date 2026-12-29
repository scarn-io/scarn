import { ScarnClient } from "./generated";
import { createApiClient } from "./create-api-client";

export {
  ScarnApiError,
  type ScarnApiErrorBody,
  type ScarnApiIssue,
} from "./errors";
export * from "./task-plane-client";
export * from "./generated";
export * from "./steps/step-definitions-client";
export * from "./clients/pipelines/pipeline-definitions-client";
export * from "./clients/automations/automations-client";
export * from "./environments/environments-client";
export * from "./concurrency-groups/concurrency-groups-client";

export type ScarnClientOptions = {
  /** Replaces `fetch` for every request, e.g. one from `createAuthenticatedFetch`. */
  fetch?:
    | ((input: RequestInfo | URL, init?: RequestInit) => Promise<Response>)
    | undefined;
};

/**
 * Creates the generated API client for the Scarn API at `baseUrl`, with one
 * property per resource (`projects`, `tasks`, `workItems`, …). Use it to
 * script against the API; pass `fetch` from `createAuthenticatedFetch` to
 * send credentials.
 *
 * It throws nothing itself. Its methods resolve to `{ data, error,
 * response }`: an error response from the API is returned as `error`
 * rather than thrown, unless the call passes `throwOnError: true`, in which
 * case it rejects with the API's error body. An error thrown by `fetch`
 * itself (a network error, a failed token mint) always rejects. The
 * per-resource clients in `@scarn/sdk/client` (`createStepDefinitionsClient`
 * and the rest) throw `ScarnApiError` instead.
 *
 * @param baseUrl The API origin, e.g. `https://api.scarn.io`, without
 * `/api`: every method's route already starts with it.
 *
 * @example
 * ```ts
 * import { createScarnClient } from "@scarn/sdk";
 *
 * const client = createScarnClient("https://api.scarn.io");
 * const { data, error } = await client.projects.getProject({
 *   path: { projectId: "proj_123" },
 * });
 * if (error !== undefined) throw new Error("Could not load the project");
 * const project = data;
 * ```
 */
export function createScarnClient(
  baseUrl: string,
  options?: ScarnClientOptions,
) {
  const client = createApiClient(baseUrl, { fetch: options?.fetch });
  return new ScarnClient({ client });
}
