import { z } from "zod";
import { codeStep, defineStep } from "@scarn/sdk/definitions/steps";
import { definePipeline, equal, succeed } from "@scarn/sdk/pipelines";

const notRun = (): never => {
  throw new Error("fixture steps never run");
};

export const screen = codeStep({
  key: "screen",
  name: "Screen",
  inputSchema: z.object({ request: z.string() }),
  resultSchema: z.object({ safe: z.boolean(), reason: z.string() }),
  fn: notRun,
});

export const answer = defineStep({
  key: "answer",
  name: "Answer",
  agentPrompt: "Answer the request.",
  input: z.object({ request: z.string() }),
});

const refused = succeed("refused");
const answered = succeed("answered");

export default definePipeline({
  key: "conversation-key",
  title: "Answer a request in its thread's conversation",
  input: z.object({ request: z.string(), threadKey: z.string() }),
  start: (run) => screen({ request: run.input.request }),
  flow: (run) => [
    screen.settings({ conversation: (r) => r.run.input["threadKey"] }).next({
      routes: [
        {
          when: (r) => equal(r.result.safe, true),
          to: (r) => answer({ request: r.input.request }),
        },
      ],
      otherwise: refused,
    }),
    answer.settings({ conversation: run.input.threadKey }).next(answered),
  ],
});
