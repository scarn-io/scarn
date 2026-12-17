import { z } from "zod";
import { createTolerantReader } from "@scarn/core/lib/db/stored-json";

/**
 * Read-side schema for `machine_projects.connector_overrides_json`: the
 * machine overrides a machine's `.scarn/.env` for the project serves, as its
 * worker last reported them (ADR 0035 decision 11). Names only, never values.
 *
 * Tolerant, not versioned: the worker reports it again with every token
 * request (about hourly), so an unreadable row reads as no overrides until
 * the next report. Structural only; the write rules live in
 * `machineConnectorOverridesInputSchema`. Unknown keys are stripped. See
 * `docs/persistence/json-columns.md`.
 */
export const storedMachineConnectorOverridesSchema = z.array(
  z.object({
    connectorId: z.string(),
    methodId: z.string(),
    envNames: z.array(z.string()),
  }),
);

export type StoredMachineConnectorOverrides = z.infer<
  typeof storedMachineConnectorOverridesSchema
>;

/** Reads a pair's `connector_overrides_json`; null (never reported) reads as none. */
export const readStoredMachineConnectorOverrides = createTolerantReader(
  storedMachineConnectorOverridesSchema
    .nullable()
    .transform((overrides): StoredMachineConnectorOverrides => overrides ?? []),
);
