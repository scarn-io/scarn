import { z } from "zod";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";

/**
 * Read-side schemas for `builder_library_picks.options_json`, one per
 * `schema_version`: the options a library pick ran the entry's `build`
 * with, as the pick's entry version parsed them.
 *
 * Structural only: options are checked against the entry's options schema
 * when they are picked, never on read, so a newer entry version that
 * tightens its schema can't make a stored pick unreadable. Each version's
 * shape is frozen here.
 *
 * A breaking change to the stored shape adds a new version, a stored schema
 * for it, a `vN → vN+1` converter and a fixture under
 * `tests/pipeline-definitions/builder/fixtures/`. See
 * `docs/persistence/json-columns.md`.
 */

const storedLibraryPickOptionsV1Schema = z.object({ options: z.json() });

export type StoredLibraryPickOptions = { options: AnyJsonValue };

export const CURRENT_LIBRARY_PICK_SCHEMA_VERSION = 1;

/** The columns of a `builder_library_picks` row the options are read from. */
export type StoredLibraryPickOptionsColumns = { optionsJson: unknown };

/** Reads a pick's `options_json` at `schemaVersion`, or explains why it is unreadable. */
export const readStoredLibraryPickOptions = createStoredReader<
  StoredLibraryPickOptionsColumns,
  StoredLibraryPickOptions,
  1
>({
  current: CURRENT_LIBRARY_PICK_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedLibraryPickOptionsV1Schema.safeParse({
        options: columns.optionsJson,
      }),
  },
});
