import { UNKNOWN_CODE_STEP_RUN, type CodeStepRun } from "./code-step-run";

/**
 * A fake `context.run` for a code step, for unit tests:
 * `fn(input, { artifactsDir, fail: failStep, run: createFakeRun() })`.
 * Every field is null unless `run` sets it.
 */
export function createFakeRun(run: Partial<CodeStepRun> = {}): CodeStepRun {
  return { ...UNKNOWN_CODE_STEP_RUN, ...run };
}
