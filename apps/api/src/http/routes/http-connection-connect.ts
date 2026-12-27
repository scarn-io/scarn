import { Elysia } from "elysia";
import { z } from "zod";
import type { AppContext } from "@scarn/core/lib/di";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import { connectHttpConnection } from "@scarn/core/connections/managed-mcp-connection/application/connect-http-connection";
import {
  startManagedConnectionResponseSchema,
  startManagedLoopbackReconnectSchema,
} from "@scarn/core/connections/managed-mcp-connection/contracts/managed-connection-contracts";
import { apiErrorResponseSchema } from "../../contracts";
import {
  createAuthenticated,
  createSessionAuthenticated,
} from "./authenticated";
import { startDepsOf } from "./managed-mcp-connections";
import {
  LOOPBACK_START_NOTE,
  loopbackStartResponses,
} from "./managed-mcp-connections-cli";
import { stdErrors } from "./task-run-route-helpers";
import { requireTrustedOrigin } from "./trusted-origin";
import { responseSchemas } from "../response-schemas";

const httpConnectionParamsSchema = z.object({
  projectId: uuidV7Schema,
  name: z.string().min(1).max(63),
});

const HTTP_CONNECT_DESCRIPTION =
  "Starts signing the project's HTTP connection `name` in with the OAuth settings it was saved with: a first connect when it has no grant, else a reconnect, in which the current grant keeps serving until the new one is confirmed. Register Scarn's callback as the redirect URI with the provider. Open `authorizationUrl` in the same browser session to authorize; the connection then awaits confirmation like any OAuth connection. A connection that isn't HTTP is 409 `MANAGED_CONNECTION_NOT_HTTP`; an HTTP connection that signs in with a key is 409 `MANAGED_CONNECTION_NOT_OAUTH`. Needs `secrets:write`.";

/**
 * Signing an HTTP connection that was saved with OAuth settings in (ADR
 * 0040, plan decision 13): from the browser, bound to its session (trusted
 * `Origin` required), or from the CLI on a loopback redirect it completes
 * itself. Both answer `no-store`, since they carry `authorizationUrl`.
 */
export const createHttpConnectionConnectRoutes = (appContext: AppContext) => {
  const startDeps = startDepsOf(appContext);
  return new Elysia()
    .use(
      new Elysia()
        .use(
          createSessionAuthenticated(appContext.createUserAuthorizationService),
        )
        .post(
          "/projects/:projectId/http-connections/:name/connect",
          {
            params: httpConnectionParamsSchema,
            beforeHandle: requireTrustedOrigin,
            response: responseSchemas({
              201: startManagedConnectionResponseSchema,
              404: apiErrorResponseSchema,
              409: apiErrorResponseSchema,
              ...stdErrors,
            }),
            detail: {
              operationId: "connectHttpConnection",
              description: HTTP_CONNECT_DESCRIPTION,
              tags: ["Connections"],
            },
          },
          async ({ params, auth, set }) => {
            const response = await connectHttpConnection(
              {
                ...httpConnectionParamsSchema.parse(params),
                binding: { kind: "browser", sessionId: auth.session.id },
              },
              { ...startDeps, userAuthz: auth.userAuthz },
            );
            set.status = 201;
            set.headers["cache-control"] = "no-store";
            return response;
          },
        ),
    )
    .use(
      new Elysia()
        .use(createAuthenticated(appContext.createUserAuthorizationService))
        .post(
          "/projects/:projectId/http-connections/:name/connect/loopback",
          {
            params: httpConnectionParamsSchema,
            body: startManagedLoopbackReconnectSchema,
            response: loopbackStartResponses,
            detail: {
              operationId: "connectHttpConnectionLoopback",
              description: `Starts signing the HTTP connection in, as \`connectHttpConnection\` does, for the CLI to complete. The provider must accept the loopback redirect. ${LOOPBACK_START_NOTE}`,
              tags: ["Connections"],
            },
          },
          async ({ params, body, auth, set }) => {
            const response = await connectHttpConnection(
              {
                ...httpConnectionParamsSchema.parse(params),
                binding: {
                  kind: "loopback",
                  redirectUri:
                    startManagedLoopbackReconnectSchema.parse(body).redirectUri,
                },
              },
              { ...startDeps, userAuthz: auth.userAuthz },
            );
            set.status = 201;
            set.headers["cache-control"] = "no-store";
            return response;
          },
        ),
    );
};
