/**
 * Self-loop: `attempt` reruns with the previous result until it passes on
 * run `passOnAttempt` (input, bound from the work item's field by the
 * default automation). `maxRuns: 5` caps it, so `99` gives up.
 */
import { definePipeline, equal, fail, succeed } from "@scarn/sdk/pipelines";
import { z } from "zod";
import { attempt } from "./steps";

const done = succeed("done");
const gaveUp = fail("gave-up", { error: "TestsStillFailing" });

export default definePipeline({
  key: "ld-loop",
  title: "Local dev: retry until it passes",
  input: z.object({ passOnAttempt: z.number().optional() }),
  start: (run) => attempt({ passOnAttempt: run.input.passOnAttempt }),
  flow: [
    attempt
      .settings({ title: "Attempt", maxRuns: 5 })
      .catch(["Scarn.MaxRunsExceeded"], gaveUp)
      .next({
        routes: [{ when: (r) => equal(r.result.passed, true), to: done }],
        otherwise: (r) => attempt({ ...r.input, previous: r.result }),
      }),
  ],
});
