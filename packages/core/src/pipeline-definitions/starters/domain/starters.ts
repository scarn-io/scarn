import { bugReproStarter } from "./bug-repro-starter";
import { ciTriageStarter } from "./ci-triage-starter";
import { errorRootCauseStarter } from "./error-root-cause-starter";
import type { Starter } from "./starter";

/** Every starter the builder offers, in the order it lists them. */
export const STARTERS: readonly Starter[] = [
  bugReproStarter,
  errorRootCauseStarter,
  ciTriageStarter,
];
