import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";

/**
 * `PUT /projects/:projectId/connectors`: the project connectors a push
 * collected (ADR 0041). Each definition is checked by
 * `parseProjectConnectorDefinition` from `@scarn/sdk/connectors`, so the
 * body only needs to be a list of objects here.
 */
export const putProjectConnectorsInputSchema = z.object({
  projectId: uuidV7Schema,
  connectors: z.array(z.record(z.string(), z.json())).max(200),
});

export type PutProjectConnectorsInput = z.input<
  typeof putProjectConnectorsInputSchema
>;

/** The shape the SDK's `putProjectConnectorsResultSchema` reads. */
export const putProjectConnectorsResultSchema = z.object({
  /** Connector ids whose definition was created or changed. */
  published: z.array(z.string()),
  /** The ids in `published` the project had no connector for before this push. */
  created: z.array(z.string()),
  /** Connector ids whose definition matched the stored one. */
  unchanged: z.array(z.string()),
  /** Connector ids stored for the project that this push doesn't contain. */
  orphaned: z.array(z.string()),
  /** Connections moved to `reconnect_required` because their definition changed. */
  reconnectRequired: z.array(
    z.object({ connectionId: uuidV7Schema, connectorId: z.string() }),
  ),
});

export type PutProjectConnectorsResult = z.infer<
  typeof putProjectConnectorsResultSchema
>;
