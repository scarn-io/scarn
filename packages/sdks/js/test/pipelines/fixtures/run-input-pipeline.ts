import { z } from "zod";
import { defineCodeStep } from "@scarn/sdk/steps";
import { definePipeline, succeed } from "@scarn/sdk/pipelines";

const notRun = (): never => {
  throw new Error("fixture steps never run");
};

export const fix = defineCodeStep({
  key: "fix-ticket",
  name: "Fix ticket",
  inputSchema: z.object({ ticket: z.string(), summary: z.string() }),
  resultSchema: z.object({ branch: z.string() }),
  fn: notRun,
});

export const report = defineCodeStep({
  key: "report-fix",
  name: "Report fix",
  inputSchema: z.object({ ticket: z.string(), branch: z.string() }),
  resultSchema: z.object({ posted: z.boolean() }),
  fn: notRun,
});

const done = succeed("done");

export default definePipeline({
  key: "run-input",
  title: "Fix a ticket named by the run's input",
  input: z.object({ ticket: z.string(), summary: z.string() }),
  start: (run) => fix({ ticket: run.input.ticket, summary: run.input.summary }),
  flow: (run) => [
    fix.next((r) =>
      report({ ticket: run.input.ticket, branch: r.result.branch }),
    ),
    report.next(done),
  ],
});
