import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { callHttpConnectionTool } from "@scarn/core/connections/managed-mcp-connection/application/call-http-connection-tool";
import { saveCustomKeyConnection } from "@scarn/core/connections/managed-mcp-connection/application/save-custom-key-connection";
import { saveHttpConnection } from "@scarn/core/connections/managed-mcp-connection/application/save-http-connection";
import { saveManagedKeyConnection } from "@scarn/core/connections/managed-mcp-connection/application/save-managed-key-connection";
import { fetchOpenApiSpec } from "@scarn/core/connections/managed-mcp-connection/application/fetch-openapi-spec";
import {
  fetchOpenApiSpecSchema,
  openApiSpecTextSchema,
} from "@scarn/core/connections/managed-mcp-connection/contracts/openapi-fetch-contracts";
import {
  customKeyConnectionSchema,
  saveCustomKeyConnectionSchema,
} from "@scarn/core/connections/managed-mcp-connection/contracts/custom-key-connection-contracts";
import {
  callHttpConnectionToolSchema,
  httpConnectionSchema,
  httpConnectionToolResultSchema,
  saveHttpConnectionSchema,
} from "@scarn/core/connections/managed-mcp-connection/contracts/http-connection-contracts";
import {
  managedKeyConnectionSchema,
  saveManagedKeyConnectionSchema,
} from "@scarn/core/connections/managed-mcp-connection/contracts/managed-key-connection-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import { createAuthenticated } from "./authenticated";
import { mapperDepsOf } from "./managed-mcp-connections";
import { stdErrors } from "./task-run-route-helpers";
import { requireTrustedOrigin } from "./trusted-origin";
import { responseSchemas } from "../response-schemas";

const connectorParamsSchema = z.object({
  projectId: uuidV7Schema,
  connectorId: z.string().min(1).max(63),
});

const customParamsSchema = z.object({
  projectId: uuidV7Schema,
  name: z.string().min(1).max(63),
});

const saveDepsOf = (
  appContext: AppContext,
  auth: { userAuthz: UserAuthorizationService },
) => ({
  ...mapperDepsOf(appContext),
  userAuthz: auth.userAuthz,
  managedConnectionRepo: appContext.managedConnectionRepo,
  managedConnectionEventRepo: appContext.managedConnectionEventRepo,
  managedConnectionPresets: appContext.managedConnectionPresets,
  managedKeySecrets: appContext.managedKeySecrets,
  managedConnectionReach: appContext.managedConnectionGuards,
  projectConnectorRepo: appContext.projectConnectorRepo,
  timeProvider: appContext.timeProvider,
});

const customDepsOf = (
  appContext: AppContext,
  auth: { userAuthz: UserAuthorizationService },
) => ({
  ...mapperDepsOf(appContext),
  userAuthz: auth.userAuthz,
  managedConnectionRepo: appContext.managedConnectionRepo,
  managedConnectionEventRepo: appContext.managedConnectionEventRepo,
  managedKeySecrets: appContext.managedKeySecrets,
  managedConnectionReach: appContext.managedConnectionGuards,
  managedOAuthAttemptRepo: appContext.managedOAuthAttemptRepo,
  timeProvider: appContext.timeProvider,
});

const customResponses = responseSchemas({
  200: customKeyConnectionSchema,
  404: apiErrorResponseSchema,
  409: apiErrorResponseSchema,
  ...stdErrors,
});

const CUSTOM_DESCRIPTION =
  "Creates or replaces the project's custom key connection `name`: an MCP URL that isn't a catalog connector's, typed in full (no options), header templates (`{ Authorization: \"Bearer {token}\" }`) and `fields` mapping each `{placeholder}` to a project secret by name (`{ project: NAME }`), never a value. Every placeholder must name a field and every field be used. The relay fills the templates from the secrets on each call, through the same guarded fetch as catalog connectors. The connection is `ready` once saved; saving again replaces it and bumps `generation`. 422 codes: `MANAGED_CONNECTION_RESOURCE_INVALID`, `MANAGED_CONNECTION_KEY_HEADERS_INVALID`, `MANAGED_CONNECTION_SECRET_MISSING`. A same-named catalog connection or another connection on the URL is 409 `MANAGED_CONNECTION_EXISTS`. Needs `secrets:write` and `settings:write`.";

const httpResponses = responseSchemas({
  200: httpConnectionSchema,
  404: apiErrorResponseSchema,
  409: apiErrorResponseSchema,
  ...stdErrors,
});

const HTTP_DESCRIPTION =
  'Creates or replaces the project\'s HTTP connection `name` (ADR 0040): a plain HTTP API the relay serves as MCP. `baseUrl` is public https with no query, fragment or credentials; `operations` (at most 100) are served as tools; `requestTool` offers the generic `http_request` tool (default off); `readOnly` serves only read-only operations (default on). The key is `headers` and/or `query` templates (`{ Authorization: "Bearer {token}" }`, `{ api_key: "{key}" }`) and `fields` mapping each `{placeholder}` to a project secret by name (`{ project: NAME }`), never a value. An operation can\'t declare a header or query key the key sets. The connection is `ready` once saved; saving again replaces it and bumps `generation`. The response adds non-blocking `warnings` and a `suggestedConnector` when `baseUrl`\'s host belongs to a catalog connector. 422 codes: `MANAGED_CONNECTION_RESOURCE_INVALID`, `MANAGED_CONNECTION_KEY_HEADERS_INVALID`, `MANAGED_CONNECTION_OPERATIONS_INVALID`, `MANAGED_CONNECTION_SECRET_MISSING`. A same-named MCP connection is 409 `MANAGED_CONNECTION_EXISTS`. Needs `secrets:write` and `settings:write`.';

const callDepsOf = (
  appContext: AppContext,
  auth: { userAuthz: UserAuthorizationService },
) => ({
  userAuthz: auth.userAuthz,
  managedConnectionRepo: appContext.managedConnectionRepo,
  managedConnectionEventRepo: appContext.managedConnectionEventRepo,
  managedOAuthGrantRepo: appContext.managedOAuthGrantRepo,
  managedGrantCrypto: appContext.managedGrantCrypto,
  managedOAuthProviders: appContext.managedOAuthProviders,
  managedOAuthClientRegistry: appContext.managedOAuthClientRegistry,
  managedAccessTokenCache: appContext.managedAccessTokenCache,
  managedHttpMcpAdapter: appContext.managedHttpMcpAdapter,
  managedKeySecrets: appContext.managedKeySecrets,
  timeProvider: appContext.timeProvider,
});

const callResponses = responseSchemas({
  200: httpConnectionToolResultSchema,
  404: apiErrorResponseSchema,
  409: apiErrorResponseSchema,
  ...stdErrors,
});

const CALL_DESCRIPTION =
  "Calls one tool of the project's HTTP connection `name` outside any run, to check an operation before a run relies on it. `tool` is an operation's name (or `http_request`), `input` its arguments. The call goes through the relay's own adapter: a read-only connection refuses writes, the key is redacted and data is labelled untrusted. The answer is the MCP tool result a run would get; API failures (4xx, 5xx, timeouts) come back with `isError: true`, and a 401 from the API records `key_rejected`. An unknown tool or invalid arguments is 422 `MANAGED_HTTP_TOOL_CALL_INVALID`. A connection that isn't HTTP is 409 `MANAGED_CONNECTION_NOT_HTTP`; one that isn't ready is 409 `MANAGED_CONNECTION_NOT_READY`. Needs `executions:write`.";

const projectParamsSchema = z.object({ projectId: uuidV7Schema });

const openApiFetchResponses = responseSchemas({
  200: openApiSpecTextSchema,
  404: apiErrorResponseSchema,
  502: apiErrorResponseSchema,
  ...stdErrors,
});

const OPENAPI_FETCH_DESCRIPTION =
  "Fetches the OpenAPI spec at `url` for the web app's import (ADR 0040), which can't read most spec URLs itself because of CORS. Only a public https URL is fetched: no credentials, private or loopback addresses refused, redirects not followed, at most 5 MiB within 15 s. Returns the body as `text`, unparsed; nothing is stored. 422 codes: `OPENAPI_SPEC_URL_INVALID`, `OPENAPI_SPEC_TOO_LARGE`. A host that can't be reached, redirects, times out or answers non-2xx is 502 `OPENAPI_SPEC_UNAVAILABLE`. Needs `settings:write`.";

const saveResponses = responseSchemas({
  200: managedKeyConnectionSchema,
  404: apiErrorResponseSchema,
  409: apiErrorResponseSchema,
  ...stdErrors,
});

/**
 * Key connections (ADR 0035): a catalog connector's `apiKey` sign-in method
 * whose fields point at project secrets by name, needing `secrets:write`; or
 * a custom key connection to a URL outside the catalog with its own header
 * templates (decision 8), or an HTTP connection to a plain API served as
 * MCP (ADR 0040), needing `settings:write` too. The
 * browser route needs a trusted `Origin`; the `/cli` twin takes the CLI's
 * access token instead, as the CLI's candidate confirm does. Neither carries
 * a secret's value.
 */
export const createManagedKeyConnectionRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .put(
      "/projects/:projectId/connectors/:connectorId/key-connection",
      {
        params: connectorParamsSchema,
        body: saveManagedKeyConnectionSchema,
        beforeHandle: requireTrustedOrigin,
        response: saveResponses,
        detail: {
          operationId: "saveManagedKeyConnection",
          description:
            "Creates or replaces the project's key connection for a catalog connector: one per connector, named after it. `method` is an offered `apiKey` sign-in method; `fields` maps every one of its fields to a project secret by name (`{ project: NAME }`), never a value; `optionChoices` must come from the connector's lists. The connection is `ready` once saved; saving again replaces the key and bumps `generation`. Deleting or renaming a referenced secret moves it to `reconnect_required` (`secret_missing`) until it is saved again. 422 codes: `MANAGED_CONNECTION_PRESET_UNKNOWN`, `MANAGED_CONNECTION_METHOD_INVALID`, `MANAGED_CONNECTION_OPTION_INVALID`, `MANAGED_CONNECTION_KEY_FIELDS_INVALID`, `MANAGED_CONNECTION_SECRET_MISSING`. A connection serving OAuth must be disconnected first (409). Needs `secrets:write`. A `connectorId` that isn't a catalog connector's names the project's connector with that id: the connection copies its backend URL for the choices (an `http-api` backend's base URL and operations), its method's header templates and fields, and points `projectConnectorId` at it; saving again copies the current definition. That also needs `settings:write`; an orphaned project connector is 422 `PROJECT_CONNECTOR_ORPHANED`, one set up on each machine (an `mcp-local` or `mcp-ref` backend) 422 `MANAGED_CONNECTION_METHOD_INVALID`, and a URL Scarn can't reach 422 `MANAGED_CONNECTION_RESOURCE_INVALID`.",
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth }) =>
        await saveManagedKeyConnection(
          { ...connectorParamsSchema.parse(params), body },
          saveDepsOf(appContext, auth),
        ),
    )
    .put(
      "/projects/:projectId/connectors/:connectorId/key-connection/cli",
      {
        params: connectorParamsSchema,
        body: saveManagedKeyConnectionSchema,
        response: saveResponses,
        detail: {
          operationId: "saveManagedKeyConnectionCli",
          description:
            "`saveManagedKeyConnection` for the CLI: takes an access token and needs no trusted `Origin`.",
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth }) =>
        await saveManagedKeyConnection(
          { ...connectorParamsSchema.parse(params), body },
          saveDepsOf(appContext, auth),
        ),
    )
    .put(
      "/projects/:projectId/custom-key-connections/:name",
      {
        params: customParamsSchema,
        body: saveCustomKeyConnectionSchema,
        beforeHandle: requireTrustedOrigin,
        response: customResponses,
        detail: {
          operationId: "saveCustomKeyConnection",
          description: CUSTOM_DESCRIPTION,
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth }) =>
        await saveCustomKeyConnection(
          { ...customParamsSchema.parse(params), body },
          customDepsOf(appContext, auth),
        ),
    )
    .put(
      "/projects/:projectId/custom-key-connections/:name/cli",
      {
        params: customParamsSchema,
        body: saveCustomKeyConnectionSchema,
        response: customResponses,
        detail: {
          operationId: "saveCustomKeyConnectionCli",
          description:
            "`saveCustomKeyConnection` for the CLI: takes an access token and needs no trusted `Origin`.",
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth }) =>
        await saveCustomKeyConnection(
          { ...customParamsSchema.parse(params), body },
          customDepsOf(appContext, auth),
        ),
    )
    .put(
      "/projects/:projectId/http-connections/:name",
      {
        params: customParamsSchema,
        body: saveHttpConnectionSchema,
        beforeHandle: requireTrustedOrigin,
        response: httpResponses,
        detail: {
          operationId: "saveHttpConnection",
          description: HTTP_DESCRIPTION,
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth }) =>
        await saveHttpConnection(
          { ...customParamsSchema.parse(params), body },
          customDepsOf(appContext, auth),
        ),
    )
    .put(
      "/projects/:projectId/http-connections/:name/cli",
      {
        params: customParamsSchema,
        body: saveHttpConnectionSchema,
        response: httpResponses,
        detail: {
          operationId: "saveHttpConnectionCli",
          description:
            "`saveHttpConnection` for the CLI: takes an access token and needs no trusted `Origin`.",
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth }) =>
        await saveHttpConnection(
          { ...customParamsSchema.parse(params), body },
          customDepsOf(appContext, auth),
        ),
    )
    .post(
      "/projects/:projectId/http-connections/:name/call",
      {
        params: customParamsSchema,
        body: callHttpConnectionToolSchema,
        beforeHandle: requireTrustedOrigin,
        response: callResponses,
        detail: {
          operationId: "callHttpConnectionTool",
          description: CALL_DESCRIPTION,
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth, request }) =>
        await callHttpConnectionTool(
          { ...customParamsSchema.parse(params), body, signal: request.signal },
          callDepsOf(appContext, auth),
        ),
    )
    .post(
      "/projects/:projectId/http-connections/:name/call/cli",
      {
        params: customParamsSchema,
        body: callHttpConnectionToolSchema,
        response: callResponses,
        detail: {
          operationId: "callHttpConnectionToolCli",
          description:
            "`callHttpConnectionTool` for the CLI: takes an access token and needs no trusted `Origin`.",
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth, request }) =>
        await callHttpConnectionTool(
          { ...customParamsSchema.parse(params), body, signal: request.signal },
          callDepsOf(appContext, auth),
        ),
    )
    .post(
      "/projects/:projectId/http-connections/openapi-fetch",
      {
        params: projectParamsSchema,
        body: fetchOpenApiSpecSchema,
        beforeHandle: requireTrustedOrigin,
        response: openApiFetchResponses,
        detail: {
          operationId: "fetchOpenApiSpec",
          description: OPENAPI_FETCH_DESCRIPTION,
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth }) =>
        await fetchOpenApiSpec(
          { projectId: projectParamsSchema.parse(params).projectId, body },
          {
            userAuthz: auth.userAuthz,
            openApiSpecFetcher: appContext.openApiSpecFetcher,
          },
        ),
    );
