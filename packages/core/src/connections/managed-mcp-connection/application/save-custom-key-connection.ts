import { connectorTemplateNames } from "@scarn/sdk/connectors";
import {
  managedConnectionNameSchema,
  normalizeMcpResourceUrl,
} from "@scarn/shared-core/connections";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreError, CoreValidationError } from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import {
  saveCustomKeyConnectionSchema,
  type CustomKeyConnectionContract,
  type SaveCustomKeyConnectionInput,
} from "../contracts/custom-key-connection-contracts";
import { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import { createManagedConnectionEvent } from "../domain/managed-connection-event";
import {
  MANAGED_CONNECTION_CUSTOM_KEY_METHOD,
  projectSecretNamesOf,
  type ManagedConnectionKeyFields,
  type ManagedConnectionKeyHeaders,
} from "../contracts/managed-connection-key-fields";
import {
  isHttpConnectionServer,
  type ManagedConnectionServer,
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
import type { ManagedConnectionRepo } from "./managed-connection-repo";
import type { ManagedKeySecrets } from "./managed-key-secrets";
import { managedConnectionResourceInvalid } from "./managed-mcp-server-prober";

/** Whether the connection guards may call a URL (https, or a test loopback origin). */
export type ManagedConnectionReach = { reaches(url: string): boolean };

export type SaveCustomKeyConnectionDeps =
  ManagedConnectionContractMapperDeps & {
    userAuthz: UserAuthorizationService;
    managedConnectionRepo: ManagedConnectionRepo;
    managedConnectionEventRepo: ManagedConnectionEventRepo;
    managedKeySecrets: ManagedKeySecrets;
    managedConnectionReach: ManagedConnectionReach;
    timeProvider: TimeProvider;
  };

type ResolvedCustomKey = {
  label: string | undefined;
  server: ManagedConnectionServer;
  keyHeaders: ManagedConnectionKeyHeaders;
  keyFields: ManagedConnectionKeyFields;
};

export const invalid = (
  message: string,
  code: string,
  meta?: Record<string, unknown>,
) => new CoreValidationError(message, code, meta);

/**
 * Every `{placeholder}` in the templates (headers, and an HTTP connection's
 * query keys) names a field and every field is used; header names compared
 * case-insensitively are distinct.
 */
export const customKeyTemplateProblems = (
  headers: Readonly<Record<string, string>>,
  fields: readonly string[],
  query: Readonly<Record<string, string>> = {},
): { unknown: string[]; unused: string[]; repeatedHeaders: string[] } => {
  const named = new Set(fields);
  const used = new Set<string>();
  const unknown = new Set<string>();
  for (const template of [...Object.values(headers), ...Object.values(query)]) {
    for (const placeholder of connectorTemplateNames(template)) {
      used.add(placeholder);
      if (!named.has(placeholder)) unknown.add(placeholder);
    }
  }
  const seen = new Set<string>();
  const repeatedHeaders = Object.keys(headers).filter((header) => {
    const key = header.toLowerCase();
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  });
  return {
    unknown: [...unknown],
    unused: fields.filter((field) => !used.has(field)),
    repeatedHeaders,
  };
};

const resolveCustomKey = (
  input: SaveCustomKeyConnectionInput,
  reach: ManagedConnectionReach,
): ResolvedCustomKey => {
  const resource = normalizeMcpResourceUrl(input.url);
  if (resource === null) {
    throw managedConnectionResourceInvalid(
      "it must be an absolute https URL without a query, fragment or credentials",
    );
  }
  if (!reach.reaches(resource)) {
    throw managedConnectionResourceInvalid("it must be an https URL");
  }
  const problems = customKeyTemplateProblems(
    input.headers,
    Object.keys(input.fields),
  );
  if (
    problems.unknown.length > 0 ||
    problems.unused.length > 0 ||
    problems.repeatedHeaders.length > 0
  ) {
    throw invalid(
      "Every {placeholder} in a header must name a field, every field must be used, and each header given once",
      "MANAGED_CONNECTION_KEY_HEADERS_INVALID",
      problems,
    );
  }
  return {
    label: input.label,
    server: {
      resource,
      issuerOrigin: new URL(resource).origin,
      clientRegistration: "dcr",
    },
    keyHeaders: { ...input.headers },
    keyFields: Object.fromEntries(
      Object.entries(input.fields).map(([field, reference]) => [
        field,
        { project: reference.project },
      ]),
    ),
  };
};

export const requireCustomKeyWriter = async (
  userAuthz: UserAuthorizationService,
  projectId: UuidV7,
  dbExecutor?: DbExecutor,
): Promise<void> => {
  const membership = await requireConnectionWriter(
    userAuthz,
    projectId,
    dbExecutor,
  );
  if (!membership.permissions.includes("settings:write")) {
    throw new CoreError({
      code: "PROJECT_FORBIDDEN",
      message: "You do not have the settings:write permission on this project",
      status: 403,
    });
  }
};

export const requireSecretsExist = async (
  projectId: UuidV7,
  keyFields: ManagedConnectionKeyFields,
  secrets: ManagedKeySecrets,
  dbExecutor: DbExecutor,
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
 * Creates or replaces the project's custom key connection `name` (decision
 * 8): a URL that isn't a catalog connector's, header templates and fields
 * that point at project secrets. The URL must be an absolute https URL
 * without a query, fragment or credentials (422
 * `MANAGED_CONNECTION_RESOURCE_INVALID`); every `{placeholder}` must name a
 * field, every field be used and each header given once (422
 * `MANAGED_CONNECTION_KEY_HEADERS_INVALID`); every referenced secret must
 * exist (422 `MANAGED_CONNECTION_SECRET_MISSING`). The relay calls the URL
 * through the connection's guarded fetch, as for a catalog connector.
 *
 * The connection is `ready` once saved; saving again replaces the URL,
 * headers and fields and bumps `generation`. A same-named connection made
 * from a catalog connector, or another connection on the same URL, is 409
 * `MANAGED_CONNECTION_EXISTS`; a custom connection serving OAuth must be
 * disconnected first (409 `MANAGED_CONNECTION_STATE_CONFLICT`). Requires
 * `secrets:write` and `settings:write`: the caller chooses where a project
 * secret is sent. Nothing returned holds a secret value.
 */
export const saveCustomKeyConnection = async (
  input: {
    projectId: UuidV7;
    name: string;
    body: SaveCustomKeyConnectionInput;
  },
  deps: SaveCustomKeyConnectionDeps,
): Promise<CustomKeyConnectionContract> => {
  await requireCustomKeyWriter(deps.userAuthz, input.projectId);
  const name = managedConnectionNameSchema.parse(input.name);
  const resolved = resolveCustomKey(
    saveCustomKeyConnectionSchema.parse(input.body),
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
    if (
      existing &&
      (existing.preset !== null || isHttpConnectionServer(existing.server))
    ) {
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
  };
};
