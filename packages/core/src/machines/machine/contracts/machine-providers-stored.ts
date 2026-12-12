import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";

/**
 * Read-side schemas for `machines.providers_json`, one per `schema_version`.
 *
 * Structural only: the write rules in `machineProvidersInputSchema` (id
 * format, list length, model format) are not re-applied, so tightening them
 * never makes a stored machine unreadable. Unknown keys are stripped. A
 * breaking change adds a version, a `vN → vN+1` converter and a fixture under
 * `tests/machines/machine/fixtures/`. See `docs/persistence/json-columns.md`.
 */

const storedMachineProvidersV1Schema = z.object({
  ids: z.array(z.string()),
  defaultModel: z.string().nullable(),
});

export type StoredMachineProviders = z.infer<
  typeof storedMachineProvidersV1Schema
>;

export const CURRENT_MACHINE_SCHEMA_VERSION = 1;

/** The JSON column of a `machines` row. */
export type StoredMachineProvidersColumns = { providersJson: unknown };

/** Reads a row's `providers_json` at `schemaVersion` into the current shape. */
export const readStoredMachineProviders = createStoredReader<
  StoredMachineProvidersColumns,
  StoredMachineProviders,
  1
>({
  current: CURRENT_MACHINE_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedMachineProvidersV1Schema.safeParse(columns.providersJson),
  },
});
