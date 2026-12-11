/**
 * Reply wait: the agent judges whether the report has enough detail, steered
 * by its input's `detail` (bound from the work item's `detail` field by the
 * default automation). `thin` posts its questions on the work item and the
 * reply loops back into `evaluate` as `answer`; `full` skips the question.
 * Asking more than twice fails the run.
 */
import {
  definePipeline,
  equal,
  fail,
  reply,
  succeed,
} from "@scarn/sdk/pipelines";
import { z } from "zod";
import { description } from "./shop";
import { evaluate, triage } from "./steps";

const askForDetails = reply("ask-for-details");
const done = succeed("done");
const noDetail = fail("no-detail", { error: "InsufficientDetail" });

export default definePipeline({
  key: "ld-reply",
  title: "Local dev: ask for details",
  input: z.object({
    title: z.string(),
    description,
    detail: z.string().optional(),
  }),
  start: (run) =>
    evaluate({
      title: run.input.title,
      description: run.input.description,
      detail: run.input.detail,
    }),
  flow: [
    evaluate.settings({ title: "Evaluate detail", maxRuns: 3 }).next({
      routes: [
        {
          when: (r) => equal(r.result.complete, true),
          to: (r) => triage({ ...r.input }),
        },
      ],
      otherwise: (r) => askForDetails({ questions: r.result.questions }),
    }),
    askForDetails
      .settings({ title: "Ask for details", maxRuns: 2 })
      .catch(["Scarn.MaxRunsExceeded"], noDetail)
      .next((r) =>
        evaluate({
          ...r.node(evaluate).input,
          answer: r.result.body,
        }),
      ),
    triage.settings({ title: "Triage" }).next(done),
  ],
});
