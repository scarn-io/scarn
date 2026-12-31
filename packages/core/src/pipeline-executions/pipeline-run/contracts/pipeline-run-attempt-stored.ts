import { z } from "zod";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";
import type { AttemptLanes } from "./pipeline-run-attempt";
import type { EngineError } from "./pipeline-run-routing";
import {
  storedErrorV1,
  storedRunOutputV1,
  storedVisitTransitionV1,
} from "./pipeline-run-state-stored";

/**
 * Read-side schemas for the JSON columns of `pipeline_run_attempts`
 * (versioned, one `schema_version` for all three): the snapshot of how a run
 * attempt ended. All three are null while the attempt is the run's latest.
 *
 * Structural only, and frozen here. Statuses are any string, so a retired one
 * still reads; the parsed document is cast to {@link AttemptLanes}, trusting
 * the engine wrote it. `error_json` and `output_json` have the shapes of the
 * same columns on `pipeline_runs`, and a lane's arrival has the shapes of the
 * `lanes` columns: a breaking change to a shared schema bumps this table too.
 */

const storedAttemptLanesV1 = z.object({
  laneGroups: z.record(
    z.string(),
    z.object({ status: z.string(), laneCount: z.number() }),
  ),
  lanes: z.record(
    z.string(),
    z.object({
      status: z.string(),
      arrivedAtNodeId: z.string().nullable(),
      arrivalArgs: z.json().nullable(),
      arrivedFromVisitId: z.string().nullable(),
      arrivalTransition: storedVisitTransitionV1.nullable(),
      mergedIntoVisitId: z.string().nullable(),
    }),
  ),
});

const storedRunAttemptV1Schema = z
  .object({
    errorJson: storedErrorV1.nullable(),
    outputJson: storedRunOutputV1.nullable(),
    lanesJson: storedAttemptLanesV1.nullable(),
  })
  .transform((columns) => ({
    error: columns.errorJson,
    output: columns.outputJson,
    lanes: columns.lanesJson,
  }));

export const CURRENT_RUN_ATTEMPT_SCHEMA_VERSION = 1;

/** The JSON columns of a `pipeline_run_attempts` row. */
export type StoredRunAttemptColumns = {
  errorJson: unknown;
  outputJson: unknown;
  lanesJson: unknown;
};

/** An attempt's JSON columns, read into the current shapes. */
export type StoredRunAttemptDocument = {
  error: EngineError | null;
  output: AnyJsonObject | null;
  lanes: AttemptLanes | null;
};

/** Reads an attempt's JSON columns at `schemaVersion`, or explains why they are unreadable. */
export const readStoredRunAttempt = createStoredReader<
  StoredRunAttemptColumns,
  StoredRunAttemptDocument,
  1
>({
  current: CURRENT_RUN_ATTEMPT_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedRunAttemptV1Schema.safeParse(
        columns,
      ) as z.ZodSafeParseResult<StoredRunAttemptDocument>,
  },
});
