import { z } from "zod";
import { SECRET_NAME_MAX_LENGTH } from "@scarn/core/secrets/secret/contracts/secret-terms";
import { managedConnectionSchema } from "./managed-connection-contracts";

/**
 * Saving a key connection (ADR 0035): `PUT
 * /projects/:projectId/connectors/:connectorId/key-connection`. The body
 * names secrets, never values: each field of the chosen `apiKey` method
 * points at a project secret by name.
 */

/** Where a field takes its value from. Only a project secret for now. */
export const managedConnectionSecretRefSchema = z
  .object({ project: z.string().min(1).max(SECRET_NAME_MAX_LENGTH) })
  .strict();

export const saveManagedKeyConnectionSchema = z
  .object({
    /** An offered `apiKey` method id of the connector (e.g. `token`). */
    method: z.string().min(1).max(63),
    /** Option name → choice (e.g. `{ site: "datadoghq.eu" }`); defaults fill the rest. */
    optionChoices: z
      .record(z.string().min(1).max(63), z.string().min(1).max(253))
      .optional(),
    /** Field name → the secret it reads; every field of the method is required. */
    fields: z.record(
      z.string().min(1).max(63),
      managedConnectionSecretRefSchema,
    ),
    /**
     * An HTTP API connector only (ADR 0040): serve only its read-only
     * operations. New connections start read-only; a save without it keeps
     * the connection's current setting.
     */
    readOnly: z.boolean().optional(),
  })
  .strict();

export type SaveManagedKeyConnectionInput = z.infer<
  typeof saveManagedKeyConnectionSchema
>;

/** The saved connection, as every connection route shows it, plus its key's shape. */
export const managedKeyConnectionSchema = managedConnectionSchema.extend({
  method: z.string(),
  optionChoices: z.record(z.string(), z.string()),
  fields: z.record(z.string(), managedConnectionSecretRefSchema),
  /** Whether an HTTP API connection serves only read-only operations; null for an MCP connection. */
  readOnly: z.boolean().nullable(),
});

export type ManagedKeyConnectionContract = z.infer<
  typeof managedKeyConnectionSchema
>;
