/**
 * Maps `managed_mcp_connections` rows to and from connection entities. The
 * versioned `option_choices`, `key_fields`, `key_headers` and
 * `http_definition` columns are read through their stored reader at the
 * row's `schema_version`; the tolerant `discovery` cache through its own.
 * An `http` row becomes an HTTP server built from its definition; any other
 * row an MCP server, which reads without a `kind`. An HTTP row that signs in
 * with OAuth also stores its authorization URL's origin as `issuer_origin`
 * and `confidential` as `client_registration` (its client has a secret); its
 * definition's `oauth` settings stay the source of truth, so neither is read
 * back.
 */
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { managedMcpConnections } from "@scarn/core/lib/db/schema";
import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import {
  InvariantViolationError,
  PersistenceError,
} from "@scarn/core/lib/errors";
import type { Logger } from "@scarn/observability/logging";
import { readStoredManagedConnectionDiscovery } from "../contracts/managed-connection-discovery-stored";
import {
  CURRENT_MANAGED_CONNECTION_SCHEMA_VERSION,
  readStoredManagedConnectionColumns,
  type ManagedConnectionStoredColumns,
} from "../contracts/managed-connection-columns-stored";
import type { HttpConnectionDefinition } from "../contracts/http-connection-definition";
import {
  isManagedConnectionReasonCode,
  ManagedConnectionEntity,
} from "../domain/managed-connection-entity";
import { type ManagedConnectionReasonCode } from "../contracts/managed-connection-terms";
import {
  isHttpConnectionServer,
  managedConnectionClientRegistrationSchema,
  type ManagedConnectionServer,
} from "../domain/managed-connection-server";
import {
  managedDiscoveryOverridesOf,
  type ManagedConnectionDiscovery,
} from "../contracts/managed-connection-discovery";
import { confidentialClientKeyOf } from "./managed-connection-presets";

export type ManagedConnectionRow = typeof managedMcpConnections.$inferSelect;

const optionalUuid = (value: string | null): UuidV7 | null =>
  value === null ? null : parseUuidV7(value);

const reasonCodeFromRow = (
  row: ManagedConnectionRow,
): ManagedConnectionReasonCode | null => {
  if (row.reasonCode === null) {
    return null;
  }
  if (!isManagedConnectionReasonCode(row.reasonCode)) {
    throw new InvariantViolationError(
      `Managed connection ${row.id} has an unknown reason code`,
    );
  }
  return row.reasonCode;
};

/**
 * The connection's discovery overrides. `discovery` is a cache of what the
 * probe found, so an unreadable one is logged and left unset rather than
 * failing the read; the connection is re-discovered on its next start.
 */
const discoveryFromRow = (
  row: ManagedConnectionRow,
  logger: Logger,
): { discovery?: ManagedConnectionDiscovery } => {
  const read = readStoredManagedConnectionDiscovery(row.discovery);
  if (!read.success) {
    logger.error(
      {
        table: "managed_mcp_connections",
        projectId: row.projectId,
        connectionId: row.id,
        reason: read.reason,
      },
      "Stored discovery is unreadable; reading the connection without it",
    );
    return {};
  }
  return managedDiscoveryOverridesOf(read.value).length === 0
    ? {}
    : { discovery: read.value };
};

/**
 * The connection's option choices and key fields, read at the row's
 * `schema_version`. A row whose columns don't read is
 * `MANAGED_MCP_CONNECTIONS_ROW_UNREADABLE`: the choices pick the server and
 * the fields the secrets, so neither can be guessed.
 */
const storedColumnsFromRow = (
  row: ManagedConnectionRow,
): ManagedConnectionStoredColumns => {
  const read = readStoredManagedConnectionColumns(row.schemaVersion, row);
  if (!read.success) {
    throw new PersistenceError(
      `managed connection ${row.id} is unreadable: ${read.reason}`,
      "MANAGED_MCP_CONNECTIONS_ROW_UNREADABLE",
    );
  }
  return read.value;
};

const serverFromRow = (
  row: ManagedConnectionRow,
  httpDefinition: HttpConnectionDefinition | null,
  logger: Logger,
): ManagedConnectionServer => {
  if (row.kind === "http") {
    if (httpDefinition === null) {
      throw new InvariantViolationError(
        `Managed connection ${row.id} is an HTTP connection but has no definition`,
      );
    }
    return { kind: "http", resource: row.resource, definition: httpDefinition };
  }
  if (row.issuerOrigin === null) {
    throw new InvariantViolationError(
      `Managed connection ${row.id} is an MCP connection but has no issuer`,
    );
  }
  const base = {
    resource: row.resource,
    issuerOrigin: row.issuerOrigin,
    ...discoveryFromRow(row, logger),
    ...(row.scopes === null ? {} : { scopes: row.scopes }),
  };
  const clientRegistration = managedConnectionClientRegistrationSchema.parse(
    row.clientRegistration,
  );
  if (clientRegistration === "confidential") {
    if (row.preset === null) {
      throw new InvariantViolationError(
        `Managed connection ${row.id} is confidential but has no preset`,
      );
    }
    return {
      ...base,
      clientRegistration,
      confidentialConnector: confidentialClientKeyOf(row.preset),
    };
  }
  if (clientRegistration !== "supplied") {
    return { ...base, clientRegistration };
  }
  if (row.suppliedClientId === null || row.suppliedRedirectUri === null) {
    throw new InvariantViolationError(
      `Managed connection ${row.id} is supplied but has no client`,
    );
  }
  return {
    ...base,
    clientRegistration,
    suppliedClientId: row.suppliedClientId,
    suppliedRedirectUri: row.suppliedRedirectUri,
  };
};

const serverToRow = (
  server: ManagedConnectionServer,
): Pick<
  typeof managedMcpConnections.$inferInsert,
  | "kind"
  | "resource"
  | "issuerOrigin"
  | "clientRegistration"
  | "suppliedClientId"
  | "suppliedRedirectUri"
  | "discovery"
  | "scopes"
  | "httpDefinition"
> => {
  if (isHttpConnectionServer(server)) {
    const oauth = server.definition.oauth;
    return {
      kind: "http",
      resource: server.resource,
      issuerOrigin:
        oauth === undefined ? null : new URL(oauth.authorizationUrl).origin,
      clientRegistration: oauth === undefined ? null : "confidential",
      suppliedClientId: null,
      suppliedRedirectUri: null,
      discovery: {},
      scopes: null,
      httpDefinition: structuredClone(server.definition),
    };
  }
  return {
    kind: "mcp",
    httpDefinition: null,
    resource: server.resource,
    issuerOrigin: server.issuerOrigin,
    discovery: server.discovery ?? {},
    scopes: server.scopes === undefined ? null : [...server.scopes],
    clientRegistration: server.clientRegistration,
    suppliedClientId:
      server.clientRegistration === "supplied" ? server.suppliedClientId : null,
    suppliedRedirectUri:
      server.clientRegistration === "supplied"
        ? server.suppliedRedirectUri
        : null,
  };
};

export const managedConnectionFromRow = (
  row: ManagedConnectionRow,
  logger: Logger,
): ManagedConnectionEntity => {
  const { optionChoices, keyFields, keyHeaders, httpDefinition } =
    storedColumnsFromRow(row);
  return ManagedConnectionEntity.rehydrate({
    id: parseUuidV7(row.id),
    projectId: parseUuidV7(row.projectId),
    name: row.name,
    label: row.label,
    preset: row.preset,
    projectConnectorId: optionalUuid(row.projectConnectorId),
    method: row.method,
    optionChoices,
    keyFields,
    keyHeaders,
    server: serverFromRow(row, httpDefinition, logger),
    state: row.state,
    reasonCode: reasonCodeFromRow(row),
    generation: row.generation,
    version: row.version,
    activeGrantId: optionalUuid(row.activeGrantId),
    candidateGrantId: optionalUuid(row.candidateGrantId),
    connectedByUserId: optionalUuid(row.connectedByUserId),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
};

export const managedConnectionToRow = (
  entity: ManagedConnectionEntity,
): typeof managedMcpConnections.$inferInsert => {
  const { server, optionChoices, keyFields, keyHeaders, method, ...rest } =
    entity.toJSON();
  return {
    ...rest,
    ...serverToRow(server),
    method: method ?? "oauth",
    optionChoices: { ...optionChoices },
    keyFields: keyFields ? { ...keyFields } : null,
    keyHeaders: keyHeaders ? { ...keyHeaders } : null,
    schemaVersion: CURRENT_MANAGED_CONNECTION_SCHEMA_VERSION,
  };
};

/**
 * Reads a row for a bulk load: an unreadable one is reported instead of
 * thrown, so {@link readRowsSkippingUnreadable} can leave it out.
 */
export const readManagedConnectionRow = (
  row: ManagedConnectionRow,
  logger: Logger,
): StoredReadResult<ManagedConnectionEntity> => {
  const columns = readStoredManagedConnectionColumns(row.schemaVersion, row);
  return columns.success
    ? { success: true, value: managedConnectionFromRow(row, logger) }
    : columns;
};
