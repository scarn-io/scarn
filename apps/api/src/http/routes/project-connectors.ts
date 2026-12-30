import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { getConnectorDefinitionChange } from "@scarn/core/connections/managed-mcp-connection/application/get-connector-definition-change";
import { connectorDefinitionChangeSchema } from "@scarn/core/connections/managed-mcp-connection/contracts/connector-definition-change-contracts";
import { listProjectConnectors } from "@scarn/core/connections/managed-mcp-connection/application/list-project-connectors";
import { listProjectSecretUsages } from "@scarn/core/connections/managed-mcp-connection/application/list-project-secret-usages";
import { projectConnectorSchema } from "@scarn/core/connections/managed-mcp-connection/contracts/project-connector-contracts";
import { putProjectConnectors } from "@scarn/core/connections/project-connector/application/put-project-connectors";
import { projectConnectorDefinitionSchema } from "@scarn/core/connections/project-connector/contracts/project-connector-definition-format";
import { putProjectConnectorsResultSchema } from "@scarn/core/connections/project-connector/contracts/project-connector-push-contracts";
import { projectSecretUsageSchema } from "@scarn/core/connections/managed-mcp-connection/contracts/project-secret-usage-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import {
  createAuthenticated,
  createOptionallyAuthenticated,
} from "./authenticated";
import { mapperDepsOf } from "./managed-mcp-connections";
import { stdErrors } from "./task-run-route-helpers";
import { responseSchemas } from "../response-schemas";

const projectParamsSchema = z.object({ projectId: uuidV7Schema });

const connectionParamsSchema = z.object({
  projectId: uuidV7Schema,
  connectionId: uuidV7Schema,
});

const putProjectConnectorsBodySchema = z.object({
  connectors: z.array(projectConnectorDefinitionSchema).max(200),
});

/**
 * The connectors one project can use: the catalog (`@scarn/sdk/connectors`)
 * and the project connectors its pushes stored (ADR 0041), each with its
 * options, `auth` sign-in methods and the project's connection to it. Like
 * the connection reads, the list needs project membership and a non-member
 * (or anonymous caller) gets 404. The global `GET /connectors` is the old
 * environment-connector catalog. A connection made from a project connector
 * also shows what its connector's current definition would change.
 */
export const createProjectConnectorRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(
      createOptionallyAuthenticated(appContext.createUserAuthorizationService),
    )
    .get(
      "/projects/:projectId/connectors",
      {
        params: projectParamsSchema,
        response: responseSchemas({
          200: z.array(projectConnectorSchema),
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listProjectConnectors",
          description:
            "Every catalog connector, in catalog order, then every project connector the project's pushes stored, by id. `source` is `catalog` or `project`; `orphaned` is true for a project connector no pushed file contains any more (\"No longer in code\"), and always false for a catalog connector. Each comes with its options (`choices` maps each choice to its label), its `auth` sign-in methods, in the order it lists them (an `apiKey` method lists only its fields' labels and env names, never a secret) and the project's connection made from it (with the sign-in `method` id it uses), or null. An `apiKey` method is always available. A method with `available: false` can't be connected yet: `unavailableReason` is `oauth_unavailable` when OAuth can't be started (a catalog connector with no verified issuer for the default choices; for a project connector, when it isn't the connector's first OAuth method, the backend isn't a remote MCP server, or its supplied client has no loopback redirectUri), or `oauth_not_configured` when it needs a confidential client Scarn's operator hasn't set; `oauthStartable` repeats the `oauth` method's `available`. `isSetOnEachMachine` marks a connector with no `auth` (\"Set on each machine\"): each machine sets it up from its own environment and it has no connection. A project connector's `connection` is the one whose `projectConnectorId` points at it. A project connector is connected through the catalog's routes under its id: `PUT .../connectors/:connectorId/key-connection` for a key, and the OAuth start routes with `preset` set to its id. `machineOverrides` counts the project's machines that use their own key for the connector from their `.scarn/.env` and skip the project's connection (names only are reported; never values).",
          tags: ["Connections"],
        },
      },
      async ({ params, auth }) =>
        await listProjectConnectors(projectParamsSchema.parse(params), {
          ...mapperDepsOf(appContext),
          userAuthz: auth.userAuthz,
          managedConnectionRepo: appContext.managedConnectionRepo,
          managedConnectionPresets: appContext.managedConnectionPresets,
          managedConfidentialClients: appContext.managedConfidentialClients,
          timeProvider: appContext.timeProvider,
          machineRepo: appContext.machineRepo,
          projectConnectorRepo: appContext.projectConnectorRepo,
        }),
    )
    .get(
      "/projects/:projectId/mcp-connections/:connectionId/definition-change",
      {
        params: connectionParamsSchema,
        response: responseSchemas({
          200: connectorDefinitionChangeSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "getManagedMcpConnectionDefinitionChange",
          description:
            "For a connection made from a project connector: what it was approved for (`before`) and what connecting again would copy from the connector's current definition (`after`), so a person can review a `connector_definition_changed` reconnect. Each side has the URL, a key connection's header templates (with `{field}` placeholders, never values) and field names, and OAuth's scopes and supplied client. `changed` says whether the connection needs approval again; `after` is null, with `afterProblem` saying why, when the current definition can't be resolved for the connection's method and option choices. `orphaned` is true when no pushed file contains the connector any more. A connection not made from a project connector is 422 `MANAGED_CONNECTION_NOT_PROJECT_CONNECTOR`. Needs project membership.",
          tags: ["Connections"],
        },
      },
      async ({ params, auth }) =>
        await getConnectorDefinitionChange(
          connectionParamsSchema.parse(params),
          {
            userAuthz: auth.userAuthz,
            managedConnectionRepo: appContext.managedConnectionRepo,
            projectConnectorRepo: appContext.projectConnectorRepo,
            managedConnectionReach: appContext.managedConnectionGuards,
          },
        ),
    );

/**
 * `PUT /projects/:projectId/connectors`: push stores the project's project
 * connectors. Needs a caller (a session or a CLI access token) with
 * `pipelines:write`, like the rest of push.
 */
export const createProjectConnectorPushRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .put(
      "/projects/:projectId/connectors",
      {
        params: projectParamsSchema,
        body: putProjectConnectorsBodySchema,
        response: responseSchemas({
          200: putProjectConnectorsResultSchema,
          400: apiErrorResponseSchema,
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "putProjectConnectors",
          description:
            "Replaces the project's project connectors with the ones a push collected (every `defineConnector` a builder file exports that isn't a catalog connector), sent as their definitions without tool catalogs. Each is stored by its id, overwriting the one stored before; `published` lists the ones inserted or changed and `created` those of them the project had no connector for before. One whose definition is unchanged is listed in `unchanged` and keeps its push time. A stored connector the push doesn't contain is kept and listed in `orphaned`. `reconnectRequired` lists connections moved to `reconnect_required` (`connector_definition_changed`) because their connector's resolved URL, key header templates or field names, or OAuth scopes or client changed; label, description, tools and health checks don't move a connection, and connections to an orphaned connector are left alone. Connecting again copies the new definition. A body that doesn't match the connector format is 422 `VALIDATION`. One bad definition fails the whole push before anything is stored, with a 422: `CONNECTOR_ID_RESERVED` (a catalog connector's id), `PROJECT_CONNECTOR_AUTH_UNSUPPORTED` (a `githubApp` sign-in method, which only the catalog `github-app` connector can have), `PROJECT_CONNECTOR_DUPLICATE` (an id sent twice) or `PROJECT_CONNECTOR_INVALID` (naming each invalid connector and its problems). Needs `pipelines:write`.",
          tags: ["Connections"],
        },
      },
      async ({ params, body, auth }) =>
        await putProjectConnectors(
          { ...projectParamsSchema.parse(params), connectors: body.connectors },
          {
            userAuthz: auth.userAuthz,
            projectConnectorRepo: appContext.projectConnectorRepo,
            managedConnectionRepo: appContext.managedConnectionRepo,
            managedConnectionEventRepo: appContext.managedConnectionEventRepo,
            managedConnectionReach: appContext.managedConnectionGuards,
            timeProvider: appContext.timeProvider,
          },
        ),
    );

/**
 * What reads each project secret, for the secrets page's "Used by". Needs
 * `secrets:read`, like the secrets list.
 */
export const createProjectSecretUsageRoutes = (appContext: AppContext) =>
  new Elysia()
    .use(createAuthenticated(appContext.createUserAuthorizationService))
    .get(
      "/projects/:projectId/secret-usages",
      {
        params: projectParamsSchema,
        response: responseSchemas({
          200: z.array(projectSecretUsageSchema),
          404: apiErrorResponseSchema,
          ...stdErrors,
        }),
        detail: {
          operationId: "listProjectSecretUsages",
          description:
            "Every project secret name something in the project reads, sorted by name, with what reads it. Today only key connections do: each `usedBy` entry is a `connection` with its name, label, catalog `connectorId` (null for a custom connection), MCP `url` and the `fields` reading the secret. A name with no secret behind it (deleted or renamed) is listed too. Never returns a value. Needs `secrets:read`.",
          tags: ["ProjectSecrets"],
        },
      },
      async ({ params, auth }) =>
        await listProjectSecretUsages(projectParamsSchema.parse(params), {
          userAuthz: auth.userAuthz,
          managedConnectionRepo: appContext.managedConnectionRepo,
        }),
    );
