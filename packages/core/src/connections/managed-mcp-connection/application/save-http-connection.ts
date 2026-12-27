import {
  connectorForApiHost,
  httpOperationsProblems,
  httpOperationsWarnings,
  normalizeHttpBaseUrl,
} from "@scarn/sdk/connectors";
import {
  managedConnectionNameSchema,
  normalizeMcpResourceUrl,
} from "@scarn/sdk/managed-connections";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import { CoreValidationError } from "@scarn/core/lib/errors";
import {
  saveHttpConnectionSchema,
  type HttpConnectionContract,
  type SaveHttpConnectionBody,
  type SaveHttpConnectionInput,
} from "../contracts/http-connection-contracts";
import { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import { createManagedConnectionEvent } from "../domain/managed-connection-event";
import {
  MANAGED_CONNECTION_CUSTOM_KEY_METHOD,
  type ManagedConnectionKeyFields,
  type ManagedConnectionKeyHeaders,
} from "../domain/managed-connection-key-fields";
import {
  isHttpConnectionServer,
  type ManagedHttpConnectionServer,
} from "../domain/managed-connection-server";
import {
  managedConnectionNameTaken,
  managedConnectionVersionConflict,
} from "./managed-connection-access";
import { managedConnectionToContract } from "./managed-connection-contract-mapper";
import {
  customKeyTemplateProblems,
  invalid,
  requireCustomKeyWriter,
  requireSecretsExist,
  type ManagedConnectionReach,
  type SaveCustomKeyConnectionDeps,
} from "./save-custom-key-connection";

export type SaveHttpConnectionDeps = SaveCustomKeyConnectionDeps;

type ResolvedHttpConnection = {
  label: string | undefined;
  server: ManagedHttpConnectionServer;
  keyHeaders: ManagedConnectionKeyHeaders;
  keyFields: ManagedConnectionKeyFields;
  warnings: string[];
};

export const httpConnectionBaseUrlInvalid = (detail: string) =>
  new CoreValidationError(
    `The base URL can't be used: ${detail}`,
    "MANAGED_CONNECTION_RESOURCE_INVALID",
  );

/**
 * `url` normalized: a public https URL, or (in tests only) an http URL on
 * one of the guards' loopback origins, as custom key connections allow.
 */
const resolveBaseUrl = (url: string, reach: ManagedConnectionReach): string => {
  const normalized = normalizeHttpBaseUrl(url);
  if (normalized !== null) {
    return normalized;
  }
  const loopback = URL.parse(url)?.protocol === "http:" && reach.reaches(url);
  const resource = loopback ? normalizeMcpResourceUrl(url) : null;
  if (resource === null) {
    throw httpConnectionBaseUrlInvalid(
      "it must be a public https URL without a query, fragment or credentials",
    );
  }
  return resource;
};

const resolveHttpConnection = (
  body: SaveHttpConnectionBody,
  reach: ManagedConnectionReach,
): ResolvedHttpConnection => {
  const baseUrl = resolveBaseUrl(body.baseUrl, reach);
  const keyProblems = customKeyTemplateProblems(
    body.headers,
    Object.keys(body.fields),
    body.query,
  );
  if (
    keyProblems.unknown.length > 0 ||
    keyProblems.unused.length > 0 ||
    keyProblems.repeatedHeaders.length > 0
  ) {
    throw invalid(
      "Every {placeholder} in a header or query key must name a field, every field must be used, and each header given once",
      "MANAGED_CONNECTION_KEY_HEADERS_INVALID",
      keyProblems,
    );
  }
  const problems = httpOperationsProblems(body.operations, {
    reservedHeaders: Object.keys(body.headers),
    reservedQuery: Object.keys(body.query),
  });
  if (problems.length > 0) {
    throw invalid(
      `The operations can't be saved: ${problems.slice(0, 5).join("; ")}`,
      "MANAGED_CONNECTION_OPERATIONS_INVALID",
      { problems },
    );
  }
  const authQuery =
    Object.keys(body.query).length > 0 ? { ...body.query } : undefined;
  return {
    label: body.label,
    server: {
      kind: "http",
      resource: baseUrl,
      definition: {
        baseUrl,
        operations: structuredClone(body.operations),
        requestTool: body.requestTool,
        readOnly: body.readOnly,
        ...(authQuery === undefined ? {} : { authQuery }),
      },
    },
    keyHeaders: { ...body.headers },
    keyFields: Object.fromEntries(
      Object.entries(body.fields).map(([field, reference]) => [
        field,
        { project: reference.project },
      ]),
    ),
    warnings: httpOperationsWarnings(body.operations),
  };
};

const suggestedConnectorFor = (
  baseUrl: string,
): HttpConnectionContract["suggestedConnector"] => {
  const connector = connectorForApiHost(new URL(baseUrl).hostname);
  return connector === undefined
    ? null
    : { id: connector.id, label: connector.label };
};

/**
 * Creates or replaces the project's custom HTTP connection `name` (ADR
 * 0040): a plain HTTP API the relay serves as MCP, signed in to with a key
 * whose header and query-string templates are filled from fields that point
 * at project secrets. `baseUrl` must be public https without a query,
 * fragment or credentials (422 `MANAGED_CONNECTION_RESOURCE_INVALID`); every
 * `{placeholder}` must name a field, every field be used and each header
 * given once (422 `MANAGED_CONNECTION_KEY_HEADERS_INVALID`); the operations
 * must pass `httpOperationsProblems`, with the key's headers and query keys
 * reserved (422 `MANAGED_CONNECTION_OPERATIONS_INVALID`, the list in
 * `problems`); every referenced secret must exist (422
 * `MANAGED_CONNECTION_SECRET_MISSING`).
 *
 * New connections are read-only unless `readOnly: false` is sent. The
 * connection is `ready` once saved; saving again replaces the definition
 * and key and bumps `generation`, so cached tool listings are dropped. A
 * same-named MCP connection is 409 `MANAGED_CONNECTION_EXISTS`. Several
 * HTTP connections may share a base URL. Requires `secrets:write` and
 * `settings:write`. Nothing returned holds a secret value.
 */
export const saveHttpConnection = async (
  input: {
    projectId: UuidV7;
    name: string;
    body: SaveHttpConnectionInput;
  },
  deps: SaveHttpConnectionDeps,
): Promise<HttpConnectionContract> => {
  await requireCustomKeyWriter(deps.userAuthz, input.projectId);
  const name = managedConnectionNameSchema.parse(input.name);
  const resolved = resolveHttpConnection(
    saveHttpConnectionSchema.parse(input.body),
    deps.managedConnectionReach,
  );

  const saved = await getDb().transaction(async (tx) => {
    await requireCustomKeyWriter(deps.userAuthz, input.projectId, tx);
    await requireSecretsExist(
      input.projectId,
      resolved.keyFields,
      deps.managedKeySecrets,
      tx,
    );
    const now = deps.timeProvider.now();
    const useKey = {
      method: MANAGED_CONNECTION_CUSTOM_KEY_METHOD,
      optionChoices: {},
      keyFields: resolved.keyFields,
      keyHeaders: resolved.keyHeaders,
      server: resolved.server,
      savedByUserId: deps.userAuthz.actorId,
      now,
    };
    const existing = await deps.managedConnectionRepo.loadByNameForUpdate(
      input.projectId,
      name,
      tx,
    );
    if (existing && !isHttpConnectionServer(existing.server)) {
      throw managedConnectionNameTaken(name);
    }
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
        label: resolved.label ?? name,
        preset: null,
        server: resolved.server,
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
    fields: { ...saved.keyFields },
    headers: { ...saved.keyHeaders },
    query: { ...resolved.server.definition.authQuery },
    warnings: resolved.warnings,
    suggestedConnector: suggestedConnectorFor(resolved.server.resource),
  };
};
