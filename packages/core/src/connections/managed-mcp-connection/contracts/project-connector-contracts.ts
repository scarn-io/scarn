import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";
import {
  managedConnectionReasonCodeValues,
  managedConnectionStateValues,
} from "../domain/managed-connection-entity";

/**
 * The connectors one project can use (`GET /projects/:projectId/connectors`):
 * every catalog connector, then every project connector its pushes stored,
 * with its `auth` sign-in methods and the project's connection to it.
 * No contract carries secrets: an `apiKey` method lists only its fields'
 * labels and env names.
 */

export const projectConnectorOptionSchema = z.object({
  name: z.string(),
  label: z.string(),
  /** The env var a machine sets to pick a choice; null when none. */
  env: z.string().nullable(),
  default: z.string(),
  /** Choice value → label, in catalog order. */
  choices: z.record(z.string(), z.string()),
});

export const projectConnectorMethodUnavailableReasonValues = [
  /** OAuth can't be started: its preset holds it back, it has no preset, or no verified issuer. */
  "oauth_unavailable",
  /** OAuth needs a confidential client and Scarn's operator hasn't set one. */
  "oauth_not_configured",
] as const;

export const projectConnectorMethodSchema = z.object({
  /** The method's id in the connector (`oauth`, `token`, `keys`). */
  id: z.string(),
  type: z.enum(["oauth", "apiKey"]),
  label: z.string().nullable(),
  /** An `apiKey` method's fields (empty for other types). */
  fields: z.array(
    z.object({ name: z.string(), label: z.string(), env: z.string() }),
  ),
  /**
   * Whether a connection can be made with this method now, at the
   * connector's default option choices. `oauth` is available when the start
   * route would accept it; `apiKey` always is.
   */
  available: z.boolean(),
  unavailableReason: z
    .enum(projectConnectorMethodUnavailableReasonValues)
    .nullable(),
  /** Why the method is unavailable, for display; null when available. */
  unavailableMessage: z.string().nullable(),
  /**
   * A project connector's `oauth` method with a supplied client: the one
   * loopback redirect that client accepts, which the CLI must listen on.
   * Absent otherwise.
   */
  suppliedRedirectUri: z.string().optional(),
});

/** The project's connection to a connector: the preset connection named after it. */
export const projectConnectorConnectionSchema = z.object({
  id: uuidV7Schema,
  name: z.string(),
  state: z.enum(managedConnectionStateValues),
  reasonCode: z.enum(managedConnectionReasonCodeValues).nullable(),
  /** The connector's sign-in method id the connection uses (`oauth` for every OAuth connection). */
  method: z.string(),
  /** Option name → choice the connection was made with (defaults omitted on old rows). */
  optionChoices: z.record(z.string(), z.string()),
  /** A key connection's fields (field name → the project secret it reads); null for OAuth. */
  fields: z.record(z.string(), z.object({ project: z.string() })).nullable(),
});

export const projectConnectorSourceValues = ["catalog", "project"] as const;

export const projectConnectorSchema = z.object({
  id: z.string(),
  /** `catalog` for a connector from `@scarn/sdk/connectors`; `project` for one the project's builder files define, as last pushed. */
  source: z.enum(projectConnectorSourceValues),
  /** True for a project connector no pushed file contains any more ("No longer in code"); always false for a catalog connector. */
  orphaned: z.boolean(),
  label: z.string(),
  description: z.string(),
  options: z.array(projectConnectorOptionSchema),
  /** The connector's `auth` methods in catalog order; the first is the one to suggest. Empty when it has no `auth`. */
  auth: z.array(projectConnectorMethodSchema),
  /** True when the connector signs in with a connection (it has `auth`). */
  signsIn: z.boolean(),
  /** A connector with no `auth` has no connection: each machine sets it up itself. */
  isSetOnEachMachine: z.boolean(),
  /** Whether OAuth can be started at the default choices (the `oauth` method's `available`). */
  oauthStartable: z.boolean(),
  /** Null when the project has no connection created from this connector. */
  connection: projectConnectorConnectionSchema.nullable(),
  /** How many of the project's machines use their own key for it from `.scarn/.env` (a machine override). */
  machineOverrides: z.number().int().nonnegative(),
});

export type ProjectConnectorOptionContract = z.infer<
  typeof projectConnectorOptionSchema
>;
export type ProjectConnectorMethodContract = z.infer<
  typeof projectConnectorMethodSchema
>;
export type ProjectConnectorConnectionContract = z.infer<
  typeof projectConnectorConnectionSchema
>;
export type ProjectConnectorContract = z.infer<typeof projectConnectorSchema>;
