/**
 * Signing in to a project connector with OAuth (ADR 0041, plan decision
 * 15): the custom flow (probe, discovery, then a client: the connector's
 * supplied `client`, else a client ID metadata document or dynamic client
 * registration) run on the connector's resolved MCP URL with its scopes.
 * Connecting and reconnecting both copy the connector's current definition
 * into the connection.
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { ProjectConnectorRepo } from "../../project-connector/application/project-connector-repo";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import type { ManagedMcpConnectionServer } from "../domain/managed-connection-server";
import type { ManagedConnectionOptionChoices } from "../contracts/managed-connection-terms";
import { customServerOf } from "./create-custom-managed-connection";
import type { ManagedMcpServerProber } from "./managed-mcp-server-prober";
import type {
  ManagedOAuthStartBinding,
  StartManagedOAuthResponse,
} from "./open-managed-oauth-attempt";
import {
  findConnectableProjectConnector,
  projectConnectorChoices,
  projectConnectorConfigOf,
  projectConnectorOAuthCopy,
} from "./project-connector-connect";
import {
  startManagedConnection,
  type StartManagedConnectionDeps,
} from "./start-managed-connection";

export type ProjectConnectorOAuthDeps = {
  projectConnectorRepo: Pick<
    ProjectConnectorRepo,
    "findByConnectorId" | "findById"
  >;
  managedMcpServerProber: ManagedMcpServerProber;
};

const projectConnectorNameInvalid = (connectorId: string) =>
  new CoreValidationError(
    `A project connector's connection is named after it: "${connectorId}"`,
    "MANAGED_CONNECTION_NAME_INVALID",
  );

/** The server the custom flow finds for the connector's URL, client and scopes. */
const projectConnectorOAuthServer = async (
  config: ReturnType<typeof projectConnectorConfigOf>,
  optionChoices: ManagedConnectionOptionChoices,
  deps: ProjectConnectorOAuthDeps,
): Promise<ManagedMcpConnectionServer> => {
  const copy = projectConnectorOAuthCopy(config, optionChoices);
  const probe = await deps.managedMcpServerProber.probe(copy.resource, {
    clientSupplied: copy.client !== null,
  });
  const server = customServerOf(probe, copy.client);
  return copy.scopes === undefined
    ? server
    : { ...server, scopes: copy.scopes };
};

/**
 * Starts connecting the project's connector `connectorId` with OAuth, as
 * {@link startManagedConnection} does, creating the connection (named after
 * the connector, `preset` null, `project_connector_id` set) or restarting
 * it on the connector's current definition. Returns null when the project
 * has no connector `connectorId`. A `name` other than the connector id is
 * 422 `MANAGED_CONNECTION_NAME_INVALID`; an orphaned connector 422
 * `PROJECT_CONNECTOR_ORPHANED`; a connector OAuth can't be started for 422
 * `MANAGED_CONNECTION_METHOD_INVALID`; probe failures are
 * {@link ManagedMcpServerProber}'s, and a server Scarn can't register with
 * and no supplied client 422 `MANAGED_CONNECTION_CLIENT_REQUIRED`.
 */
export const startProjectConnectorConnection = async <
  B extends ManagedOAuthStartBinding,
>(
  input: {
    projectId: UuidV7;
    connectorId: string;
    name?: string | undefined;
    choices?: ManagedConnectionOptionChoices | undefined;
    binding: B;
  },
  deps: StartManagedConnectionDeps & ProjectConnectorOAuthDeps,
): Promise<StartManagedOAuthResponse<B> | null> => {
  const found = await findConnectableProjectConnector(
    deps.projectConnectorRepo,
    input.projectId,
    input.connectorId,
  );
  if (found === null) return null;
  const { entity, config } = found;
  if (input.name !== undefined && input.name !== entity.connectorId) {
    throw projectConnectorNameInvalid(entity.connectorId);
  }
  const choices = input.choices ?? {};
  const server = await projectConnectorOAuthServer(config, choices, deps);
  return await startManagedConnection(
    {
      projectId: input.projectId,
      definition: {
        name: entity.connectorId,
        label: config.label,
        preset: null,
        projectConnectorId: entity.id,
        optionChoices: projectConnectorChoices(config, choices),
        server,
      },
      binding: input.binding,
      redefine: true,
    },
    deps,
  );
};

/**
 * The server a reconnect of `connection` signs in to when it was made from
 * a project connector that is still in the project's code: the connector's
 * current definition for the connection's choices, run through the custom
 * flow again. Null for any other connection, which keeps its stored server.
 */
export const projectConnectorReconnectServer = async (
  connection: ManagedConnectionEntity,
  deps: ProjectConnectorOAuthDeps,
): Promise<ManagedMcpConnectionServer | null> => {
  if (connection.projectConnectorId === null) return null;
  const entity = await deps.projectConnectorRepo.findById(
    connection.projectConnectorId,
  );
  if (
    entity === null ||
    entity.isOrphaned ||
    entity.projectId !== connection.projectId
  ) {
    return null;
  }
  return await projectConnectorOAuthServer(
    projectConnectorConfigOf(entity),
    connection.optionChoices,
    deps,
  );
};
