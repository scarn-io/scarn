/**
 * The project connector format: what push sends for each `defineConnector`
 * a builder file exports that isn't a catalog connector (ADR 0041, plan
 * decisions 12–14). `PUT /projects/:projectId/connectors` embeds it, so the
 * SDK builds its definitions against the generated types.
 *
 * The schema checks the shape `connectorConfigProblems` needs to run;
 * `parseProjectConnectorDefinition` then applies the connector rules.
 * Backend fields and health-check fields the schema doesn't name are kept as
 * sent, so their own checks see them.
 */
import { z } from "zod";
import { toolHealthCheckSchema } from "@scarn/shared-core/steps";

const envValueSchema = z.union([
  z.string(),
  z.looseObject({ kind: z.string() }),
]);
const envValuesSchema = z.record(z.string(), envValueSchema);

export const projectConnectorBackendSchema = z
  .discriminatedUnion("type", [
    z.looseObject({
      type: z.literal("mcp-remote"),
      url: z.string(),
      headers: envValuesSchema.optional(),
    }),
    z.looseObject({
      type: z.literal("mcp-local"),
      command: z.array(z.string()),
      environment: envValuesSchema.optional(),
    }),
    z.looseObject({ type: z.literal("mcp-ref"), name: z.string() }),
    z.looseObject({
      type: z.literal("http-api"),
      baseUrl: z.string(),
      operations: z.array(
        z.looseObject({
          name: z.string(),
          description: z.string(),
          method: z.string(),
          path: z.string(),
        }),
      ),
    }),
  ])
  .meta({
    id: "ProjectConnectorBackend",
    description:
      "Where a project connector's tools come from: a remote, local or referenced MCP server, or an HTTP API. `Env.*` values are in their serialized form.",
  });

export const projectConnectorSignInMethodSchema = z
  .discriminatedUnion("type", [
    z.object({
      id: z.string(),
      type: z.literal("oauth"),
      label: z.string().optional(),
      scopes: z.array(z.string()).optional(),
      client: z
        .object({ id: z.string(), redirectUri: z.string().optional() })
        .optional(),
    }),
    z.object({
      id: z.string(),
      type: z.literal("apiKey"),
      label: z.string(),
      fields: z.array(
        z.object({ name: z.string(), label: z.string(), env: z.string() }),
      ),
      headers: z.record(z.string(), z.string()),
    }),
    z.object({
      id: z.string(),
      type: z.literal("githubApp"),
      label: z.string().optional(),
    }),
  ])
  .meta({
    id: "ProjectConnectorSignInMethod",
    description:
      "A way to connect to a project connector, with its id: `oauth`, or `apiKey` with the fields a key connection fills and the header templates over them. `githubApp` is accepted in the body only so push can refuse it with `PROJECT_CONNECTOR_AUTH_UNSUPPORTED`: the project's GitHub App installation signs in only the catalog `github-app` connector.",
  });

/** The JSON shape of a project connector; unknown top-level keys are dropped. */
export const projectConnectorDefinitionSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    description: z.string(),
    options: z.array(
      z.object({
        name: z.string(),
        label: z.string(),
        env: z.string().optional(),
        default: z.string(),
        choices: z.array(z.object({ value: z.string(), label: z.string() })),
      }),
    ),
    backend: projectConnectorBackendSchema.optional(),
    auth: z.array(projectConnectorSignInMethodSchema).optional(),
    healthChecks: z.array(z.looseObject({ name: z.string() })).optional(),
  })
  .meta({
    id: "ProjectConnectorDefinition",
    description:
      "A project connector as push sends it, without its tool catalog. Options, choices, sign-in methods, their fields and health checks are lists in authored order, each entry carrying its key.",
  });

/** One project connector as the PUT route's body takes it. */
export type ProjectConnectorDefinitionBody = z.input<
  typeof projectConnectorDefinitionSchema
>;

/**
 * One health check on a project connector, without its `name`: a tool check
 * without `kind` or `mcp` (the connector's server is the check's server),
 * plus whether it is on.
 */
export const projectConnectorHealthCheckSchema = toolHealthCheckSchema
  .omit({ kind: true, mcp: true, name: true })
  .extend({ enabled: z.boolean().optional() })
  .strict();
