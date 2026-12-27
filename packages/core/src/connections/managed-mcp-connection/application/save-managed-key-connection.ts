import {
  connectorById,
  defaultConnectorChoices,
  normalizeHttpBaseUrl,
  offeredSignInMethods,
  resolveConnectorUrl,
  type ApiKeySignInMethod,
  type Connector,
  type HttpConnectorServer,
} from "@scarn/sdk/connectors";
import { normalizeMcpResourceUrl } from "@scarn/sdk/managed-connections";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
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
} from "../domain/managed-connection-key-fields";
import {
  isHttpConnectionServer,
  type ManagedConnectionOptionChoices,
  type ManagedConnectionServer,
  type ManagedHttpConnectionServer,
} from "../domain/managed-connection-server";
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
import type { ManagedConnectionPresets } from "./managed-connection-preset";
import type { ManagedConnectionRepo } from "./managed-connection-repo";
import type { ManagedKeySecrets } from "./managed-key-secrets";

export type SaveManagedKeyConnectionDeps =
  ManagedConnectionContractMapperDeps & {
    userAuthz: UserAuthorizationService;
    managedConnectionRepo: ManagedConnectionRepo;
    managedConnectionEventRepo: ManagedConnectionEventRepo;
    managedConnectionPresets: ManagedConnectionPresets;
    managedKeySecrets: ManagedKeySecrets;
    timeProvider: TimeProvider;
  };

type ResolvedKeyConnection = {
  connector: Connector;
  method: string;
  optionChoices: ManagedConnectionOptionChoices;
  keyFields: ManagedConnectionKeyFields;
  server: ManagedConnectionServer;
  /** The read-only switch the body asked for, if any. */
  readOnly: boolean | undefined;
};

const invalid = (
  message: string,
  code: string,
  meta?: Record<string, unknown>,
) => new CoreValidationError(message, code, meta);

const apiKeyMethodOf = (
  connector: Connector,
  methodId: string,
): ApiKeySignInMethod => {
  const offered = offeredSignInMethods(connector).find(
    ([id]) => id === methodId,
  );
  const method = offered?.[1];
  if (method?.type !== "apiKey") {
    throw invalid(
      `${connector.label} doesn't offer a key sign-in method "${methodId}"`,
      "MANAGED_CONNECTION_METHOD_INVALID",
    );
  }
  return method;
};

const keyFieldsFor = (
  method: ApiKeySignInMethod,
  fields: SaveManagedKeyConnectionInput["fields"],
): ManagedConnectionKeyFields => {
  const expected = Object.keys(method.fields);
  const missing = expected.filter((name) => fields[name] === undefined);
  const unknown = Object.keys(fields).filter(
    (name) => !expected.includes(name),
  );
  if (missing.length > 0 || unknown.length > 0) {
    throw invalid(
      `The method's fields are ${expected.join(", ")}; every one needs a secret and no other is accepted`,
      "MANAGED_CONNECTION_KEY_FIELDS_INVALID",
      { missing, unknown },
    );
  }
  return Object.fromEntries(
    expected.map((name) => [name, { project: fields[name]?.project ?? "" }]),
  );
};

/**
 * An HTTP API connector's server (ADR 0040): its base URL for the choices,
 * normalized, serving the catalog's operations. It starts read-only; the
 * save decides the switch.
 */
const httpKeyServerFor = (
  label: string,
  server: HttpConnectorServer,
  url: string | undefined,
): ManagedHttpConnectionServer => {
  const baseUrl = url === undefined ? null : normalizeHttpBaseUrl(url);
  if (baseUrl === null) {
    throw invalid(
      `${label} has no public HTTPS API a connection can use`,
      "MANAGED_CONNECTION_METHOD_INVALID",
    );
  }
  return {
    kind: "http",
    resource: baseUrl,
    definition: {
      baseUrl,
      operations: structuredClone(server.operations),
      requestTool: false,
      readOnly: true,
    },
  };
};

/**
 * The read-only switch a save leaves an HTTP connection with: the body's
 * when given, else the existing connection's, else on. Sending it for an
 * MCP connector is 422 `MANAGED_CONNECTION_READ_ONLY_UNSUPPORTED`.
 */
const withReadOnly = (
  server: ManagedConnectionServer,
  requested: boolean | undefined,
  existing: ManagedConnectionServer | undefined,
): ManagedConnectionServer => {
  if (!isHttpConnectionServer(server)) {
    if (requested !== undefined) {
      throw invalid(
        "Only an HTTP API connector has a read-only switch",
        "MANAGED_CONNECTION_READ_ONLY_UNSUPPORTED",
      );
    }
    return server;
  }
  const readOnly =
    requested ??
    (existing !== undefined && isHttpConnectionServer(existing)
      ? existing.definition.readOnly
      : true);
  return { ...server, definition: { ...server.definition, readOnly } };
};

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
  if (connector.server?.type === "http") {
    return httpKeyServerFor(connector.label, connector.server, url);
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
        confidentialConnector: connector.id,
      }
    : { ...base, clientRegistration: preset?.clientRegistration ?? "dcr" };
};

const resolveKeyConnection = (
  connectorId: string,
  input: SaveManagedKeyConnectionInput,
  presets: ManagedConnectionPresets,
): ResolvedKeyConnection => {
  const connector = connectorById(connectorId);
  if (connector === undefined) {
    throw invalid(
      `Unknown connector "${connectorId}"`,
      "MANAGED_CONNECTION_PRESET_UNKNOWN",
    );
  }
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
  const resolved = resolveKeyConnection(
    input.connectorId,
    saveManagedKeyConnectionSchema.parse(input.body),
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

  return {
    ...(await managedConnectionToContract(saved, deps)),
    method: saved.method,
    optionChoices: { ...saved.optionChoices },
    fields: { ...saved.keyFields },
    readOnly: isHttpConnectionServer(saved.server)
      ? saved.server.definition.readOnly
      : null,
  };
};
