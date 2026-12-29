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

export function createScarnClient(
  baseUrl: string,
  options?: ScarnClientOptions,
) {
  const client = createApiClient(baseUrl, { fetch: options?.fetch });
  return new ScarnClient({ client });
}
