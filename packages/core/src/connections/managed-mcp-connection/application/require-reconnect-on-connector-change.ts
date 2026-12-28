/**
 * Approval on change (ADR 0035, ADR 0041, plan decision 16): when a push
 * changes a project connector, each connection made from it is checked
 * against the new definition, in the push's transaction. The connection's
 * copy is rebuilt from the new definition for the connection's own method
 * and option choices, and only what decides where a secret or grant goes is
 * compared: the resolved URL, the key method's header templates and field
 * names, and OAuth's scopes and supplied client. Label, description, tools
 * (an `http-api` backend's operations included), health checks and a local
 * backend's `environment` never need approval.
 *
 * A connection whose copy no longer matches, or whose method or option
 * choices the new definition can't resolve, moves to `reconnect_required`
 * with `connector_definition_changed`; connecting again copies the new
 * definition. Only a serving connection moves: one already
 * `reconnect_required`, disconnected or mid sign-in is left alone, since
 * finishing it starts from the current definition anyway.
 */
import { isDeepStrictEqual } from "node:util";
import type { ProjectConnectorConfig } from "@scarn/sdk/connectors";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ProjectConnectorEntity } from "../../project-connector/domain/project-connector-entity";
import {
  isServingManagedConnection,
  type ManagedConnectionEntity,
} from "../domain/managed-connection-entity";
import type { ManagedConnectionEventRepo } from "./managed-connection-event-repo";
import type { ManagedConnectionRepo } from "./managed-connection-repo";
import { apiKeyMethodOf } from "./managed-key-methods";
import {
  projectConnectorConfigOf,
  projectConnectorKeyCopy,
  projectConnectorOAuthCopy,
} from "./project-connector-connect";
import { requireReconnect } from "./require-managed-reconnect";
import type { ManagedConnectionReach } from "./save-custom-key-connection";

export type RequireReconnectOnConnectorChangeDeps = {
  managedConnectionRepo: ManagedConnectionRepo;
  managedConnectionEventRepo: ManagedConnectionEventRepo;
  managedConnectionReach: ManagedConnectionReach;
};

/** A connection a push moved to `reconnect_required`. */
export type ConnectorChangeReconnect = {
  connectionId: UuidV7;
  connectorId: string;
};

const sortedNames = (names: Iterable<string>) => [...names].sort();

const sameScopes = (
  left: readonly string[] | undefined,
  right: readonly string[] | undefined,
) =>
  left === undefined || right === undefined
    ? left === right
    : isDeepStrictEqual(
        sortedNames(new Set(left)),
        sortedNames(new Set(right)),
      );

const keyCopyChanged = (
  connection: ManagedConnectionEntity,
  config: ProjectConnectorConfig,
  reach: ManagedConnectionReach,
): boolean => {
  const method = apiKeyMethodOf(config, connection.method);
  const copy = projectConnectorKeyCopy(
    config,
    method,
    connection.optionChoices,
    reach,
  );
  return (
    copy.server.kind !== connection.server.kind ||
    copy.server.resource !== connection.server.resource ||
    !isDeepStrictEqual(copy.keyHeaders, connection.keyHeaders ?? {}) ||
    !isDeepStrictEqual(
      sortedNames(Object.keys(method.fields)),
      sortedNames(Object.keys(connection.keyFields ?? {})),
    )
  );
};

const oauthCopyChanged = (
  connection: ManagedConnectionEntity,
  config: ProjectConnectorConfig,
): boolean => {
  const copy = projectConnectorOAuthCopy(config, connection.optionChoices);
  const server = connection.server;
  if (server.kind === "http" || copy.resource !== server.resource) {
    return true;
  }
  if (!sameScopes(copy.scopes, server.scopes)) return true;
  if (server.clientRegistration === "supplied") {
    return (
      copy.client?.clientId !== server.suppliedClientId ||
      copy.client.redirectUri !== server.suppliedRedirectUri
    );
  }
  return copy.client !== null;
};

/**
 * Whether `connection` needs approval again for `connector`'s current
 * definition: its copy differs, or the definition no longer resolves for
 * the connection's method and choices.
 */
export const connectorApprovalChanged = (
  connection: ManagedConnectionEntity,
  connector: ProjectConnectorEntity,
  reach: ManagedConnectionReach,
): boolean => {
  try {
    const config = projectConnectorConfigOf(connector);
    return connection.keyFields === null
      ? oauthCopyChanged(connection, config)
      : keyCopyChanged(connection, config, reach);
  } catch {
    return true;
  }
};

/**
 * Inside the push's transaction: moves each serving connection to a
 * changed connector whose copy needs approval again to
 * `reconnect_required` (`connector_definition_changed`), recorded as done
 * by the pusher, and returns them in creation order.
 */
export const requireReconnectOnConnectorChange = async (
  input: {
    projectId: UuidV7;
    changed: readonly ProjectConnectorEntity[];
    actorUserId: UuidV7;
    now: Date;
  },
  deps: RequireReconnectOnConnectorChangeDeps,
  tx: DbExecutor,
): Promise<ConnectorChangeReconnect[]> => {
  const connectors = new Map(
    input.changed.map((connector) => [connector.id, connector]),
  );
  const candidates = await deps.managedConnectionRepo.listByProjectConnectorIds(
    input.projectId,
    [...connectors.keys()],
    tx,
  );
  const moved: ConnectorChangeReconnect[] = [];
  for (const { id } of candidates) {
    const connection = await deps.managedConnectionRepo.loadForUpdate(
      input.projectId,
      id,
      tx,
    );
    const connector =
      connection?.projectConnectorId == null
        ? undefined
        : connectors.get(connection.projectConnectorId);
    if (
      connection === null ||
      connector === undefined ||
      !isServingManagedConnection(connection) ||
      !connectorApprovalChanged(
        connection,
        connector,
        deps.managedConnectionReach,
      )
    ) {
      continue;
    }
    await requireReconnect(
      connection,
      "connector_definition_changed",
      [],
      input.now,
      deps,
      tx,
      input.actorUserId,
    );
    moved.push({
      connectionId: connection.id,
      connectorId: connector.connectorId,
    });
  }
  return moved;
};
