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

const refused = succeed("refused", (r) => ({ reply: r.result["reason"] }));
const answered = succeed("answered", (r) => ({ reply: r.result["summary"] }));
const crashed = succeed("crashed", { reply: "Something went wrong" });

export default definePipeline({
  key: "run-output",
  title: "Answer a request, and hand back the reply",
  input: z.object({ request: z.string() }),
  output: z.object({ reply: z.string() }),
  start: (run) => screen({ request: run.input.request }),
  flow: (run) => [
    screen.catch(["Scarn.All"], crashed).next({
      routes: [
        {
          when: (r) => equal(r.result.safe, true),
          to: answer({ request: run.input.request }),
        },
      ],
      otherwise: refused,
    }),
    answer.next(answered),
  ],
});
