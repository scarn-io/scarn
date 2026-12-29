/**
 * `PUT /api/projects/:projectId/connectors`: replaces a project's project
 * connectors with the ones a push collected (plan decision 14). Connectors
 * the push no longer contains are kept, marked orphaned, and connections
 * whose approved definition changed move to `reconnect_required`
 * (decision 16).
 */
import type { ScarnClientOptions } from "../client";
import { createApiClient } from "../create-api-client";
import { ScarnApiError } from "../errors";
import { Connections } from "../generated/sdk.gen";
import type {
  ProjectConnectorDefinition as ProjectConnectorDefinitionBody,
  PutApiProjectsByProjectIdConnectorsResponses,
} from "../generated/types.gen";
import type { ProjectConnectorDefinition } from "./project-connector-definition";

export type PutProjectConnectorsBody = {
  readonly connectors: readonly ProjectConnectorDefinition[];
};

export type PutProjectConnectorsResult =
  PutApiProjectsByProjectIdConnectorsResponses[200];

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
          connectors: body.connectors.map(
            (connector) => connector as ProjectConnectorDefinitionBody,
          ),
        },
      });
      if (result.error !== undefined) {
        throw new ScarnApiError({
          body: result.error,
          status: result.response.status,
        });
      }
      return result.data;
    },
  };
}
