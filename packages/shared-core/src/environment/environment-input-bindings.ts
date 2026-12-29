/**
 * The input bindings a reference to a named environment carries (a pipeline
 * step node, a step, a task execution config). Core's environment format
 * re-exports them; the input schema rules themselves stay there.
 */
import { z } from "zod";
import { MAX_ENV_VAR_VALUE_LENGTH } from "./env-vars";

/** An input's name: what follows `inputs.` in an `{{inputs.NAME}}` token. */
export const ENVIRONMENT_INPUT_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const environmentInputBindingsSchema = z
  .record(
    z
      .string()
      .regex(
        ENVIRONMENT_INPUT_NAME_PATTERN,
        `must match ${String(ENVIRONMENT_INPUT_NAME_PATTERN)}`,
      ),
    z.string().max(MAX_ENV_VAR_VALUE_LENGTH),
  )
  .describe(
    "A named environment's input bindings: each value a literal or an `{{input.…}}` template over the step's input. Unbound inputs take their defaults from the environment.",
  );
