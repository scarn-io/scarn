/**
 * `PUT /api/projects/:projectId/connectors`: replaces a project's project
 * connectors with the ones a push collected (plan decision 14). Connectors
 * the push no longer contains are kept, marked orphaned, and connections
 * whose approved definition changed move to `reconnect_required`
 * (decision 16).
 */
import type { ScarnClientOptions } from "../client";
import { createApiClient } from "../create-api-client";
import { Connections } from "../generated/sdk.gen";
import type { PutApiProjectsByProjectIdConnectorsResponses } from "../generated/types.gen";
import type { ProjectConnectorDefinition } from "./project-connector-definition";

export type PutProjectConnectorsBody = {
  readonly connectors: readonly ProjectConnectorDefinition[];
};

export type PutProjectConnectorsResult =
  PutApiProjectsByProjectIdConnectorsResponses[200];

type ApiError = {
  title?: string;
  detail?: string;
  code?: string;
  status?: number;
};

/** Thrown when the API rejects a project-connectors request. */
export class ProjectConnectorsApiError extends Error {
  readonly code: string | undefined;
  readonly status: number | undefined;

  constructor(error: ApiError, status: number | undefined) {
    super(error.detail ?? error.title ?? JSON.stringify(error));
    this.name = "ProjectConnectorsApiError";
    this.code = error.code;
    this.status = error.status ?? status;
  }
}

export type ProjectConnectorsClient = {
  put(
    projectId: string,
    body: PutProjectConnectorsBody,
  ): Promise<PutProjectConnectorsResult>;
};

export function createProjectConnectorsClient(
  baseUrl: string,
  options?: ScarnClientOptions,
): ProjectConnectorsClient {
  const connections = new Connections({
    client: createApiClient(baseUrl, { fetch: options?.fetch }),
  });
  return {
    put: async (projectId, body) => {
      const result = await connections.putProjectConnectors({
        path: { projectId },
        body: {
          connectors: body.connectors.map((connector) => ({ ...connector })),
        },
      });
      if (result.error !== undefined) {
        throw new ProjectConnectorsApiError(
          result.error,
          result.response.status,
        );
      }
      return result.data;
    },
  };
}
