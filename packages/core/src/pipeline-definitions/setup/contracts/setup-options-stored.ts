import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";

/**
 * Read-side schemas for `setups.options_json`, one per `schema_version`.
 * A library setup stores the member's options for its entry's `build`; a
 * custom setup stores none (Customize clears them), so its `options_json`
 * is ignored. The reader takes the row's `kind` with the column and returns
 * them as one discriminated value.
 *
 * Structural only: the options are checked against the entry's options
 * schema when they are written (install, Reconfigure), never on read, so a
 * newer entry version that tightens its schema can't make a stored setup
 * unreadable ("Reconfigure first" is the rebuild's job). Each version's
 * shape is frozen here.
 *
 * A breaking change to the stored shape adds a new version, a stored schema
 * for it, a `vN → vN+1` converter and a fixture under
 * `tests/pipeline-definitions/setup/fixtures/`. See
 * `docs/persistence/json-columns.md`.
 */

const storedSetupOptionsV1Schema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("library"),
    options: z.json(),
  }),
  z.object({ kind: z.literal("custom") }),
]);

export type StoredSetupOptions =
  | { kind: "library"; options: AnyJsonValue }
  | { kind: "custom" };

export const CURRENT_SETUP_SCHEMA_VERSION = 1;

/** The columns of a `setups` row the options are read from. */
export type StoredSetupOptionsColumns = {
  kind: string;
  optionsJson: unknown;
};

/**
 * Reads a row's `options_json` at `schemaVersion` for its `kind`, or
 * explains why it is unreadable.
 */
export const readStoredSetupOptions = createStoredReader<
  StoredSetupOptionsColumns,
  StoredSetupOptions,
  1
>({
  current: CURRENT_SETUP_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedSetupOptionsV1Schema.safeParse({
        kind: columns.kind,
        options: columns.optionsJson,
      }),
  },
});
