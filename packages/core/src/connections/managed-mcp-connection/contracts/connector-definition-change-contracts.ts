import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";

/**
 * What a connection to a project connector was approved for and what its
 * connector's current definition would copy instead
 * (`GET /projects/:projectId/mcp-connections/:connectionId/definition-change`,
 * plan decision 16). Only what decides where a secret or grant goes is
 * shown: the URL, a key method's header templates (whose `{field}`
 * placeholders stay unfilled) and field names, and OAuth's scopes and
 * supplied client. Never a secret value.
 */

export const connectorDefinitionCopySchema = z.object({
  /** The MCP URL, or an HTTP API's base URL. */
  url: z.string(),
  /** A key connection's header templates; null for OAuth. */
  headers: z.record(z.string(), z.string()).nullable(),
  /** A key connection's field names, sorted; null for OAuth. */
  fields: z.array(z.string()).nullable(),
  /** OAuth's scopes, sorted; null for a key, or when the server's advertised scopes are asked for. */
  scopes: z.array(z.string()).nullable(),
  /** OAuth's supplied client; null when Scarn registers its own or for a key. */
  client: z
    .object({ clientId: z.string(), redirectUri: z.string() })
    .nullable(),
});

export const connectorDefinitionChangeSchema = z.object({
  connectionId: uuidV7Schema,
  connectorId: z.string(),
  /** True when no pushed file contains the connector any more; it can't be connected again until one does. */
  orphaned: z.boolean(),
  /** `key` or `oauth`: how the connection signs in. */
  signIn: z.enum(["key", "oauth"]),
  /** The connector's sign-in method id the connection uses. */
  method: z.string(),
  /** Whether the connection needs approval again for the current definition. */
  changed: z.boolean(),
  /** What the connection was approved for. */
  before: connectorDefinitionCopySchema,
  /** What connecting again would copy; null when the current definition can't be resolved for the connection's method and option choices. */
  after: connectorDefinitionCopySchema.nullable(),
  /** Why `after` is null; null otherwise. */
  afterProblem: z.string().nullable(),
});

export type ConnectorDefinitionCopyContract = z.infer<
  typeof connectorDefinitionCopySchema
>;
export type ConnectorDefinitionChangeContract = z.infer<
  typeof connectorDefinitionChangeSchema
>;
