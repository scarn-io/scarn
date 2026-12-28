import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { SaveManagedKeyConnectionInput } from "../contracts/managed-key-connection-contracts";
import { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import { createManagedConnectionEvent } from "../domain/managed-connection-event";
import {
  managedConnectionNameTaken,
  managedConnectionResourceTaken,
  managedConnectionVersionConflict,
} from "./managed-connection-access";
import type { ManagedConnectionEventRepo } from "./managed-connection-event-repo";
import type { ManagedConnectionRepo } from "./managed-connection-repo";
import {
  apiKeyMethodOf,
  keyFieldsFor,
  withReadOnly,
} from "./managed-key-methods";
import type { ManagedKeySecrets } from "./managed-key-secrets";
import {
  findConnectableProjectConnector,
  projectConnectorChoices,
  projectConnectorKeyCopy,
  type ConnectableProjectConnector,
} from "./project-connector-connect";
import {
  requireCustomKeyWriter,
  requireSecretsExist,
  type ManagedConnectionReach,
} from "./save-custom-key-connection";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { ProjectConnectorRepo } from "../../project-connector/application/project-connector-repo";

export type SaveProjectConnectorKeyConnectionDeps = {
  userAuthz: UserAuthorizationService;
  managedConnectionRepo: ManagedConnectionRepo;
  managedConnectionEventRepo: ManagedConnectionEventRepo;
  managedKeySecrets: ManagedKeySecrets;
  managedConnectionReach: ManagedConnectionReach;
  projectConnectorRepo: Pick<ProjectConnectorRepo, "findByConnectorId">;
  timeProvider: TimeProvider;
};

const resolveCopy = (
  connector: ConnectableProjectConnector,
  body: SaveManagedKeyConnectionInput,
  reach: ManagedConnectionReach,
) => {
  const { config } = connector;
  const method = apiKeyMethodOf(config, body.method);
  const keyFields = keyFieldsFor(method, body.fields);
  const optionChoices = body.optionChoices ?? {};
  const copy = projectConnectorKeyCopy(config, method, optionChoices, reach);
  return {
    keyFields,
    ...copy,
    optionChoices: projectConnectorChoices(config, optionChoices),
  };
};

/**
 * Creates or replaces the key connection to the project's connector
 * `connectorId` (ADR 0041, plan decision 15), as
 * `saveCustomKeyConnection` does for a URL: the connection copies the
 * backend's URL for the choices, the method's header templates (with each
 * `{option}` filled in) and its fields, and points `project_connector_id`
 * at the connector. Its `name` is the connector id and `preset` null.
 * Saving again copies the connector's current definition. Requires
 * `secrets:write` and `settings:write`, since the definition chooses where a
 * project secret is sent. Returns null when the project has no connector
 * `connectorId`; errors are {@link findConnectableProjectConnector}'s,
 * {@link projectConnectorKeyCopy}'s and the catalog key save's.
 */
export const saveProjectConnectorKeyConnection = async (
  input: {
    projectId: UuidV7;
    connectorId: string;
    body: SaveManagedKeyConnectionInput;
  },
  deps: SaveProjectConnectorKeyConnectionDeps,
): Promise<ManagedConnectionEntity | null> => {
  await requireCustomKeyWriter(deps.userAuthz, input.projectId);
  const found = await findConnectableProjectConnector(
    deps.projectConnectorRepo,
    input.projectId,
    input.connectorId,
  );
  if (found === null) return null;
  const resolved = resolveCopy(found, input.body, deps.managedConnectionReach);
  const name = found.entity.connectorId;

  return await getDb().transaction(async (tx) => {
    await requireCustomKeyWriter(deps.userAuthz, input.projectId, tx);
    const current = await findConnectableProjectConnector(
      deps.projectConnectorRepo,
      input.projectId,
      input.connectorId,
      tx,
    );
    if (current?.entity.contentHash !== found.entity.contentHash) {
      throw managedConnectionVersionConflict();
    }
    await requireSecretsExist(
      input.projectId,
      resolved.keyFields,
      deps.managedKeySecrets,
      tx,
    );
    const now = deps.timeProvider.now();
    const existing = await deps.managedConnectionRepo.loadByNameForUpdate(
      input.projectId,
      name,
      tx,
    );
    if (existing && existing.projectConnectorId !== found.entity.id) {
      throw managedConnectionNameTaken(name);
    }
    const sameResource = await deps.managedConnectionRepo.loadByResource(
      input.projectId,
      resolved.server.resource,
      tx,
    );
    if (sameResource && sameResource.id !== existing?.id) {
      throw managedConnectionResourceTaken(sameResource.name);
    }
    const server = withReadOnly(
      resolved.server,
      input.body.readOnly,
      existing?.server,
    );
    const useKey = {
      method: input.body.method,
      optionChoices: resolved.optionChoices,
      keyFields: resolved.keyFields,
      keyHeaders: resolved.keyHeaders,
      server,
      savedByUserId: deps.userAuthz.actorId,
      now,
    };
    let connection: ManagedConnectionEntity;
    if (existing) {
      connection = existing.useKey(useKey);
      if (
        !(await deps.managedConnectionRepo.saveIfVersion(
          connection,
          existing.version,
          tx,
        ))
      ) {
        throw managedConnectionVersionConflict();
      }
    } else {
      connection = ManagedConnectionEntity.create({
        projectId: input.projectId,
        name,
        label: found.config.label,
        preset: null,
        projectConnectorId: found.entity.id,
        optionChoices: resolved.optionChoices,
        server,
        now,
      }).useKey(useKey);
      await deps.managedConnectionRepo.insert(connection, tx);
    }
    await deps.managedConnectionEventRepo.append(
      createManagedConnectionEvent({
        projectId: input.projectId,
        connectionId: connection.id,
        actorUserId: deps.userAuthz.actorId,
        type: "key_saved",
        generation: connection.generation,
        createdAt: now,
      }),
      tx,
    );
    return connection;
  });
};
