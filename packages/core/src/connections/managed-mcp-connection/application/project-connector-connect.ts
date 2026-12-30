/**
 * What connecting a project connector (ADR 0041, plan decision 15) copies
 * from its stored definition into the connection: the backend's URL for the
 * option choices, and the sign-in method's header templates and fields (a
 * key) or scopes and supplied client (OAuth). The relay reads only the
 * connection's copy, so a later push changes nothing until the connection is
 * connected again.
 *
 * Only an `mcp-remote` backend connects with either method, and an
 * `http-api` backend with a key; an `mcp-local` or `mcp-ref` backend, or a
 * connector without `auth`, is set on each machine and is 422
 * `MANAGED_CONNECTION_METHOD_INVALID`. An orphaned connector is 422
 * `PROJECT_CONNECTOR_ORPHANED`.
 */
import {
  connectorTemplateNames,
  defaultConnectorChoices,
  fillConnectorTemplate,
  projectConnectorConfig,
  resolveConnectorUrl,
  type ApiKeySignInMethod,
  type OAuthSignInMethod,
  type ProjectConnectorConfig,
  type ProjectConnectorDefinition,
} from "@scarn/sdk/connectors";
import { normalizeMcpResourceUrl } from "@scarn/shared-core/connections";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { ProjectConnectorRepo } from "../../project-connector/application/project-connector-repo";
import type { ProjectConnectorEntity } from "../../project-connector/domain/project-connector-entity";
import {
  isLoopbackRedirectUri,
  parseLoopbackRedirectUri,
} from "../domain/loopback-redirect";
import type { ManagedConnectionKeyHeaders } from "../contracts/managed-connection-key-fields";
import type { ManagedConnectionServer } from "../domain/managed-connection-server";
import type { ManagedConnectionOptionChoices } from "../contracts/managed-connection-terms";
import { httpKeyServerFor, invalidKeyConnection } from "./managed-key-methods";

/** Whether the connection guards may call a URL (https, or a test loopback origin). */
type Reach = { reaches(url: string): boolean };

/** A project connector found for connecting, with its definition in record shape. */
export type ConnectableProjectConnector = {
  entity: ProjectConnectorEntity;
  config: ProjectConnectorConfig;
};

export const projectConnectorOrphaned = (connectorId: string) =>
  invalidKeyConnection(
    `The project connector "${connectorId}" is no longer in the project's code; push a file that defines it before connecting it`,
    "PROJECT_CONNECTOR_ORPHANED",
  );

/** The connector's definition in `defineConnector`'s record shape. */
export const projectConnectorConfigOf = (
  entity: ProjectConnectorEntity,
): ProjectConnectorConfig =>
  projectConnectorConfig(entity.definition as ProjectConnectorDefinition);

/**
 * The project's non-orphaned connector `connectorId`, or null when the
 * project has none. An orphaned one is 422 `PROJECT_CONNECTOR_ORPHANED`.
 */
export const findConnectableProjectConnector = async (
  repo: Pick<ProjectConnectorRepo, "findByConnectorId">,
  projectId: UuidV7,
  connectorId: string,
  dbExecutor?: DbExecutor,
): Promise<ConnectableProjectConnector | null> => {
  const entity = await repo.findByConnectorId(
    projectId,
    connectorId,
    dbExecutor,
  );
  if (entity === null) return null;
  if (entity.isOrphaned) throw projectConnectorOrphaned(connectorId);
  return { entity, config: projectConnectorConfigOf(entity) };
};

const notConnectable = (label: string, why: string) =>
  invalidKeyConnection(
    `${label} can't be connected: ${why}`,
    "MANAGED_CONNECTION_METHOD_INVALID",
  );

/** The connector's resolved URL; a choice it doesn't list is 422 `MANAGED_CONNECTION_OPTION_INVALID`. */
const resolvedUrlOf = (
  config: ProjectConnectorConfig,
  optionChoices: ManagedConnectionOptionChoices,
): string | undefined => {
  try {
    return resolveConnectorUrl(config, optionChoices);
  } catch (error) {
    throw invalidKeyConnection(
      (error as Error).message,
      "MANAGED_CONNECTION_OPTION_INVALID",
    );
  }
};

const mcpResourceOf = (
  config: ProjectConnectorConfig,
  url: string | undefined,
  reach?: Reach,
): string => {
  const resource = url === undefined ? null : normalizeMcpResourceUrl(url);
  if (resource === null || reach?.reaches(resource) === false) {
    throw invalidKeyConnection(
      `${config.label}'s MCP URL can't be used: it must be an absolute https URL without a query, fragment or credentials`,
      "MANAGED_CONNECTION_RESOURCE_INVALID",
    );
  }
  return resource;
};

/** Every option choice filled in: the given ones over the defaults. */
export const projectConnectorChoices = (
  config: ProjectConnectorConfig,
  optionChoices: ManagedConnectionOptionChoices,
): Record<string, string> => ({
  ...defaultConnectorChoices(config),
  ...optionChoices,
});

/**
 * The method's header templates with each `{option}` filled from the
 * choices, leaving only `{field}` placeholders, as a custom key
 * connection's templates are.
 */
const keyHeadersOf = (
  method: ApiKeySignInMethod,
  choices: Readonly<Record<string, string>>,
): ManagedConnectionKeyHeaders =>
  Object.fromEntries(
    Object.entries(method.headers).map(([header, template]) => {
      const values = Object.fromEntries(
        connectorTemplateNames(template).map((name) => [
          name,
          Object.hasOwn(method.fields, name) ? `{${name}}` : choices[name],
        ]),
      ) as Record<string, string>;
      return [header, fillConnectorTemplate(template, values)];
    }),
  );

/** What a key connection to a project connector stores besides its fields. */
export type ProjectConnectorKeyCopy = {
  server: ManagedConnectionServer;
  keyHeaders: ManagedConnectionKeyHeaders;
};

/**
 * The server and header templates a key connection to `config` copies, for
 * `optionChoices`. An `mcp-remote` backend's URL must be one the guards
 * reach (422 `MANAGED_CONNECTION_RESOURCE_INVALID`); an `http-api`
 * backend's base URL a public https URL.
 */
export const projectConnectorKeyCopy = (
  config: ProjectConnectorConfig,
  method: ApiKeySignInMethod,
  optionChoices: ManagedConnectionOptionChoices,
  reach: Reach,
): ProjectConnectorKeyCopy => {
  const url = resolvedUrlOf(config, optionChoices);
  const keyHeaders = keyHeadersOf(
    method,
    projectConnectorChoices(config, optionChoices),
  );
  const backend = config.backend;
  if (backend?.type === "http-api") {
    return { server: httpKeyServerFor(config.label, backend, url), keyHeaders };
  }
  if (backend?.type !== "mcp-remote") {
    throw notConnectable(
      config.label,
      "only a remote MCP server or an HTTP API is reached through a connection; each machine sets this one up itself",
    );
  }
  const resource = mcpResourceOf(config, url, reach);
  return {
    server: {
      resource,
      issuerOrigin: new URL(resource).origin,
      clientRegistration: "dcr",
    },
    keyHeaders,
  };
};

/** The project connector's first `oauth` method, if it has one. */
export const oauthMethodOf = (
  config: ProjectConnectorConfig,
): [id: string, method: OAuthSignInMethod] | undefined =>
  Object.entries(config.auth ?? {}).find(
    (entry): entry is [string, OAuthSignInMethod] => entry[1].type === "oauth",
  );

/** Why OAuth can't be started for `config`, or null when it can. */
export const projectConnectorOAuthProblem = (
  config: ProjectConnectorConfig,
): string | null => {
  const method = oauthMethodOf(config)?.[1];
  if (method === undefined) return `${config.label} has no OAuth sign-in`;
  if (config.backend?.type !== "mcp-remote") {
    return `${config.label} signs in with OAuth only to a remote MCP server; its backend is ${config.backend?.type ?? "missing"}`;
  }
  if (
    method.client !== undefined &&
    !isLoopbackRedirectUri(method.client.redirectUri ?? "")
  ) {
    return `${config.label}'s OAuth client needs a loopback redirectUri (http://localhost, 127.0.0.1 or [::1]) for the CLI to sign in on`;
  }
  return null;
};

/** What the custom OAuth flow runs with for a project connector. */
export type ProjectConnectorOAuthCopy = {
  resource: string;
  scopes: readonly string[] | undefined;
  client: { clientId: string; redirectUri: string } | null;
};

/**
 * The resolved MCP URL, scopes and supplied client the custom OAuth flow
 * runs with for `config`, for `optionChoices`. A connector OAuth can't be
 * started for is 422 `MANAGED_CONNECTION_METHOD_INVALID`; a supplied
 * client's redirect must be a loopback URL (422
 * `MANAGED_CONNECTION_REDIRECT_INVALID`). Whether Scarn may reach the URL
 * is the probe's check.
 */
export const projectConnectorOAuthCopy = (
  config: ProjectConnectorConfig,
  optionChoices: ManagedConnectionOptionChoices,
): ProjectConnectorOAuthCopy => {
  const problem = projectConnectorOAuthProblem(config);
  const method = oauthMethodOf(config)?.[1];
  if (problem !== null || method === undefined) {
    throw notConnectable(config.label, problem ?? "it has no OAuth sign-in");
  }
  const resource = mcpResourceOf(config, resolvedUrlOf(config, optionChoices));
  return {
    resource,
    scopes:
      method.scopes === undefined ? undefined : [...new Set(method.scopes)],
    client:
      method.client === undefined
        ? null
        : {
            clientId: method.client.id,
            redirectUri: parseLoopbackRedirectUri(
              method.client.redirectUri ?? "",
            ),
          },
  };
};
