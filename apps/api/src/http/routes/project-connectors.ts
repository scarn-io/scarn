import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { listProjectConnectors } from "@scarn/core/connections/managed-mcp-connection/application/list-project-connectors";
import { listProjectSecretUsages } from "@scarn/core/connections/managed-mcp-connection/application/list-project-secret-usages";
import { projectConnectorSchema } from "@scarn/core/connections/managed-mcp-connection/contracts/project-connector-contracts";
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

/**
 * The connector catalog (`@scarn/sdk/connectors`) as one project sees it:
 * each connector's options, offered sign-in methods and the project's
 * connection to it. Like the connection reads, it needs project membership
 * and a non-member (or anonymous caller) gets 404. The global `GET
 * /connectors` is the old environment-connector catalog.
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
            "Every catalog connector, in catalog order, with its options (`choices` maps each choice to its label), the sign-in methods it offers (an `apiKey` method lists only its fields' labels and env names, never a secret) and the project's connection made from it (with the sign-in `method` id it uses), or null. An `apiKey` method is always available. A method with `available: false` can't be connected yet: `unavailableReason` is `oauth_unavailable` when OAuth can't be started (it isn't offered yet, or has no verified issuer), or `oauth_not_configured` when it needs a confidential client Scarn's operator hasn't set; `oauthStartable` repeats the `oauth` method's `available`. `isSetOnEachMachine` marks a connector whose server runs locally: each machine sets it up and it has no connection. `machineOverrides` counts the project's machines that use their own key for the connector from their `.scarn/.env` and skip the project's connection (names only are reported; never values).",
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
        }),
    )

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
