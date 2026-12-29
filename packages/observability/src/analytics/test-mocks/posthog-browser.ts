import { spyOn } from "bun:test";
import posthog from "posthog-js";

/**
 * Spies on the posthog-js singleton. Call it at the top of each test file:
 * `bun test` restores spies when a file ends, so spies made once by a shared
 * module would be gone for the next file.
 */
export function installPosthogTestMock() {
  return {
    init: spyOn(posthog, "init").mockImplementation(() => posthog),
    capture: spyOn(posthog, "capture").mockImplementation(() => undefined),
    identify: spyOn(posthog, "identify").mockImplementation(() => undefined),
    reset: spyOn(posthog, "reset").mockImplementation(() => undefined),
    captureException: spyOn(posthog, "captureException").mockImplementation(
      () => undefined,
    ),
  };
}
