/**
 * The difference between what a connection to a project connector was
 * approved for and what its connector's current definition would copy
 * (plan decision 16), for `scarn connections reconnect` and the settings
 * page's "Needs approval". Built from the same copies
 * `connectorApprovalChanged` compares, so `changed` agrees with the push
 * that moved the connection. Requires membership, like the other
 * connection reads.
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { ProjectConnectorRepo } from "../../project-connector/application/project-connector-repo";
import type {
  ConnectorDefinitionChangeContract,
  ConnectorDefinitionCopyContract,
} from "../contracts/connector-definition-change-contracts";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import {
  managedConnectionNotFound,
  requireConnectionReader,
} from "./managed-connection-access";
import type { ManagedConnectionRepo } from "./managed-connection-repo";
import { apiKeyMethodOf } from "./managed-key-methods";
import {
  projectConnectorConfigOf,
  projectConnectorKeyCopy,
  projectConnectorOAuthCopy,
} from "./project-connector-connect";
import { connectorApprovalChanged } from "./require-reconnect-on-connector-change";
import type { ManagedConnectionReach } from "./save-custom-key-connection";

export type GetConnectorDefinitionChangeDeps = {
  userAuthz: UserAuthorizationService;
  managedConnectionRepo: Pick<ManagedConnectionRepo, "findById">;
  projectConnectorRepo: Pick<ProjectConnectorRepo, "findById">;
  managedConnectionReach: ManagedConnectionReach;
};

const sorted = (names: Iterable<string>) => [...new Set(names)].sort();

const notFromProjectConnector = (name: string) =>
  new CoreValidationError(
    `The connection "${name}" wasn't made from a project connector, so it has no definition to compare`,
    "MANAGED_CONNECTION_NOT_PROJECT_CONNECTOR",
  );

const approvedCopy = (
  connection: ManagedConnectionEntity,
): ConnectorDefinitionCopyContract => {
  const server = connection.server;
  if (connection.keyFields !== null) {
    return {
      url: server.resource,
      headers: { ...(connection.keyHeaders ?? {}) },
      fields: sorted(Object.keys(connection.keyFields)),
      scopes: null,
      client: null,
    };
  }
  const mcp = server.kind === "http" ? null : server;
  return {
    url: server.resource,
    headers: null,
    fields: null,
    scopes: mcp?.scopes === undefined ? null : sorted(mcp.scopes),
    client:
      mcp?.clientRegistration === "supplied"
        ? {
            clientId: mcp.suppliedClientId,
            redirectUri: mcp.suppliedRedirectUri,
          }
        : null,
  };
};

const currentCopy = (
  connection: ManagedConnectionEntity,
  config: ReturnType<typeof projectConnectorConfigOf>,
  reach: ManagedConnectionReach,
): ConnectorDefinitionCopyContract => {
  if (connection.keyFields !== null) {
    const method = apiKeyMethodOf(config, connection.method);
    const copy = projectConnectorKeyCopy(
      config,
      method,
      connection.optionChoices,
      reach,
    );
    return {
      url: copy.server.resource,
      headers: copy.keyHeaders,
      fields: sorted(Object.keys(method.fields)),
      scopes: null,
      client: null,
    };
  }
  const copy = projectConnectorOAuthCopy(config, connection.optionChoices);
  return {
    url: copy.resource,
    headers: null,
    fields: null,
    scopes: copy.scopes === undefined ? null : sorted(copy.scopes),
    client: copy.client,
  };
};

/**
 * The connection's approved copy and the current definition's. A
 * connection not made from a project connector is 422
 * `MANAGED_CONNECTION_NOT_PROJECT_CONNECTOR`; a missing one 404.
 */
export const getConnectorDefinitionChange = async (
  input: { projectId: UuidV7; connectionId: UuidV7 },
  deps: GetConnectorDefinitionChangeDeps,
): Promise<ConnectorDefinitionChangeContract> => {
  await requireConnectionReader(deps.userAuthz, input.projectId);
  const connection = await deps.managedConnectionRepo.findById(
    input.projectId,
    input.connectionId,
  );
  if (!connection) throw managedConnectionNotFound(input.connectionId);
  const connector =
    connection.projectConnectorId === null
      ? null
      : await deps.projectConnectorRepo.findById(connection.projectConnectorId);
  if (connector === null || connector.projectId !== input.projectId) {
    throw notFromProjectConnector(connection.name);
  }
  let after: ConnectorDefinitionCopyContract | null = null;
  let afterProblem: string | null = null;
  try {
    after = currentCopy(
      connection,
      projectConnectorConfigOf(connector),
      deps.managedConnectionReach,
    );
  } catch (error) {
    afterProblem = error instanceof Error ? error.message : String(error);
  }
  return {
    connectionId: connection.id,
    connectorId: connector.connectorId,
    orphaned: connector.isOrphaned,
    signIn: connection.keyFields === null ? "oauth" : "key",
    method: connection.method,
    changed: connectorApprovalChanged(
      connection,
      connector,
      deps.managedConnectionReach,
    ),
    before: approvedCopy(connection),
    after,
    afterProblem,
  };
};
