import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";

/**
 * What reads a project's secrets (`GET /projects/:projectId/secret-usages`),
 * for the secrets page's "Used by". Each entry is tagged by `kind` so other
 * readers can join the union; a custom key connection is a `connection` with
 * `connectorId: null`.
 */

export const projectSecretUserSchema = z.object({
  kind: z.literal("connection"),
  connectionId: uuidV7Schema,
  /** The connection's name (`datadog`, or a custom connection's name). */
  name: z.string(),
  label: z.string(),
  /** The catalog connector it was made from; null for a custom connection. */
  connectorId: z.string().nullable(),
  /** The MCP URL the connection calls. */
  url: z.string(),
  /** The connection's fields reading this secret (e.g. `token`). */
  fields: z.array(z.string()),
});

export const projectSecretUsageSchema = z.object({
  secretName: z.string(),
  usedBy: z.array(projectSecretUserSchema),
});

export type ProjectSecretUserContract = z.infer<typeof projectSecretUserSchema>;
export type ProjectSecretUsageContract = z.infer<
  typeof projectSecretUsageSchema
>;
