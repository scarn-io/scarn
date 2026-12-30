import {
  connectorById,
  defaultConnectorChoices,
  resolveConnectorUrl,
  type Connector,
} from "@scarn/sdk/connectors";
import { normalizeMcpResourceUrl } from "@scarn/shared-core/connections";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  saveManagedKeyConnectionSchema,
  type ManagedKeyConnectionContract,
  type SaveManagedKeyConnectionInput,
} from "../contracts/managed-key-connection-contracts";
import { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import { createManagedConnectionEvent } from "../domain/managed-connection-event";
import {
  projectSecretNamesOf,
  type ManagedConnectionKeyFields,
} from "../contracts/managed-connection-key-fields";
import {
  isHttpConnectionServer,
  type ManagedConnectionServer,
} from "../domain/managed-connection-server";
import { type ManagedConnectionOptionChoices } from "../contracts/managed-connection-terms";
import {
  managedConnectionNameTaken,
  managedConnectionResourceTaken,
  managedConnectionVersionConflict,
  requireConnectionWriter,
} from "./managed-connection-access";
import {
  managedConnectionToContract,
  type ManagedConnectionContractMapperDeps,
} from "./managed-connection-contract-mapper";
import type { ManagedConnectionEventRepo } from "./managed-connection-event-repo";
import {
  confidentialClientKey,
  type ManagedConnectionPresets,
} from "./managed-connection-preset";
import type { ManagedConnectionRepo } from "./managed-connection-repo";
import type { ManagedKeySecrets } from "./managed-key-secrets";
import {
  apiKeyMethodOf,
  httpKeyServerFor,
  invalidKeyConnection,
  keyFieldsFor,
  withReadOnly,
} from "./managed-key-methods";
import {
  saveProjectConnectorKeyConnection,
  type SaveProjectConnectorKeyConnectionDeps,
} from "./save-project-connector-key-connection";

export type SaveManagedKeyConnectionDeps =
  ManagedConnectionContractMapperDeps & {
    userAuthz: UserAuthorizationService;
    managedConnectionRepo: ManagedConnectionRepo;
    managedConnectionEventRepo: ManagedConnectionEventRepo;
    managedConnectionPresets: ManagedConnectionPresets;
    managedKeySecrets: ManagedKeySecrets;
    timeProvider: TimeProvider;
  } & Omit<SaveProjectConnectorKeyConnectionDeps, "userAuthz">;

type ResolvedKeyConnection = {
  connector: Connector;
  method: string;
  optionChoices: ManagedConnectionOptionChoices;
  keyFields: ManagedConnectionKeyFields;
  server: ManagedConnectionServer;
  /** The read-only switch the body asked for, if any. */
  readOnly: boolean | undefined;
};

const invalid = invalidKeyConnection;

/**
 * The server a key connection talks to: the connector's URL for the choices,
 * normalized. Its issuer and client registration are the OAuth preset's when
 * it has one (so switching to OAuth later keeps the same server), else the
 * URL's origin and `dcr`; a key connection never signs in with them.
 */
const keyServerFor = (
  connector: Connector,
  optionChoices: ManagedConnectionOptionChoices,
  presets: ManagedConnectionPresets,
): ManagedConnectionServer => {
  let url: string | undefined;
  try {
    url = resolveConnectorUrl(connector, optionChoices);
  } catch (error) {
    throw invalid(
      (error as Error).message,
      "MANAGED_CONNECTION_OPTION_INVALID",
    );
  }
  if (connector.backend?.type === "http-api") {
    return httpKeyServerFor(connector.label, connector.backend, url);
  }
  const resource = url === undefined ? null : normalizeMcpResourceUrl(url);
  if (resource === null) {
    throw invalid(
      `${connector.label} has no remote MCP server a connection can use`,
      "MANAGED_CONNECTION_METHOD_INVALID",
    );
  }
  const preset = presets.get(connector.id, optionChoices);
  const base = {
    resource,
    issuerOrigin: preset?.issuerOrigin ?? new URL(resource).origin,
    ...(preset?.scopes === undefined ? {} : { scopes: preset.scopes }),
  };
  return preset?.clientRegistration === "confidential"
    ? {
        ...base,
        clientRegistration: "confidential",
        confidentialConnector: confidentialClientKey(connector.id, preset),
      }
    : { ...base, clientRegistration: preset?.clientRegistration ?? "dcr" };
};

const unknownConnector = (connectorId: string) =>
  invalid(
    `Unknown connector "${connectorId}"`,
    "MANAGED_CONNECTION_PRESET_UNKNOWN",
  );

const resolveKeyConnection = (
  connector: Connector,
  input: SaveManagedKeyConnectionInput,
  presets: ManagedConnectionPresets,
): ResolvedKeyConnection => {
  const method = apiKeyMethodOf(connector, input.method);
  const keyFields = keyFieldsFor(method, input.fields);
  const server = keyServerFor(connector, input.optionChoices ?? {}, presets);
  return {
    connector,
    method: input.method,
    optionChoices: {
      ...defaultConnectorChoices(connector),
      ...input.optionChoices,
    },
    keyFields,
    server,
    readOnly: input.readOnly,
  };
};

const requireSecretsExist = async (
  projectId: UuidV7,
  keyFields: ManagedConnectionKeyFields,
  secrets: ManagedKeySecrets,
  dbExecutor?: DbExecutor,
): Promise<void> => {
  const names = projectSecretNamesOf(keyFields);
  const existing = await secrets.existingProjectSecretNames(
    projectId,
    names,
    dbExecutor,
  );
  const missing = names.filter((name) => !existing.has(name));
  if (missing.length > 0) {
    throw invalid(
      `The project has no secret named ${missing.join(", ")}`,
      "MANAGED_CONNECTION_SECRET_MISSING",
      { missing },
    );
  }
};

const keyConnectionContract = async (
  saved: ManagedConnectionEntity,
  deps: ManagedConnectionContractMapperDeps,
): Promise<ManagedKeyConnectionContract> => ({
  ...(await managedConnectionToContract(saved, deps)),
  method: saved.method,
  optionChoices: { ...saved.optionChoices },
  fields: { ...saved.keyFields },
  readOnly: isHttpConnectionServer(saved.server)
    ? saved.server.definition.readOnly
    : null,
});

/**
 * Creates or replaces the project's key connection for catalog connector
 * `connectorId` (ADR 0035): one per connector per project, named after it
 * like the OAuth preset path. The method must be one of the connector's
 * offered `apiKey` methods (else 422 `MANAGED_CONNECTION_METHOD_INVALID`),
 * each choice one the connector lists (422
 * `MANAGED_CONNECTION_OPTION_INVALID`), every field of the method given and
 * no other (422 `MANAGED_CONNECTION_KEY_FIELDS_INVALID`), and every
 * referenced project secret must exist (422
 * `MANAGED_CONNECTION_SECRET_MISSING`, `meta.missing` names them). An unknown
 * connector is 422 `MANAGED_CONNECTION_PRESET_UNKNOWN`.
 *
 * An id that isn't a catalog connector's names the project's connector
 * with that id instead (ADR 0041): see
 * {@link saveProjectConnectorKeyConnection}.
 *
 * An HTTP API connector (ADR 0040) is saved as an HTTP connection on its
 * base URL serving the catalog's operations. It starts read-only; `readOnly`
 * turns writes on or off, and a save without it keeps the current setting.
 *
 * The connection is `ready` once saved. Saving again (another method,
 * choices or fields, or after a referenced secret was deleted) replaces the
 * key and bumps `generation`, so runs pinned to the old key fail at seal. A
 * same-named connection from something else, or another connection on the
 * same MCP URL, is 409 `MANAGED_CONNECTION_EXISTS`; one serving or
 * connecting OAuth must be disconnected first (409
 * `MANAGED_CONNECTION_STATE_CONFLICT`). Requires `secrets:write`. Nothing
 * returned holds a secret value.
 */
export const saveManagedKeyConnection = async (
  input: {
    projectId: UuidV7;
    connectorId: string;
    body: SaveManagedKeyConnectionInput;
  },
  deps: SaveManagedKeyConnectionDeps,
): Promise<ManagedKeyConnectionContract> => {
  await requireConnectionWriter(deps.userAuthz, input.projectId);
  const body = saveManagedKeyConnectionSchema.parse(input.body);
  const connector = connectorById(input.connectorId);
  if (connector === undefined) {
    const saved = await saveProjectConnectorKeyConnection(
      { ...input, body },
      deps,
    );
    if (saved === null) throw unknownConnector(input.connectorId);
    return await keyConnectionContract(saved, deps);
  }
  const resolved = resolveKeyConnection(
    connector,
    body,
    deps.managedConnectionPresets,
  );
  const name = resolved.connector.id;

  const saved = await getDb().transaction(async (tx) => {
    await requireConnectionWriter(deps.userAuthz, input.projectId, tx);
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
    if (existing && existing.preset !== name) {
      throw managedConnectionNameTaken(name);
    }
    const server = withReadOnly(
      resolved.server,
      resolved.readOnly,
      existing?.server,
    );
    const useKey = {
      method: resolved.method,
      optionChoices: resolved.optionChoices,
      keyFields: resolved.keyFields,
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
      const sameResource = await deps.managedConnectionRepo.loadByResource(
        input.projectId,
        server.resource,
        tx,
      );
      if (sameResource) {
        throw managedConnectionResourceTaken(sameResource.name);
      }
      connection = ManagedConnectionEntity.create({
        projectId: input.projectId,
        name,
        label: resolved.connector.label,
        preset: name,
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

  return await keyConnectionContract(saved, deps);
};
