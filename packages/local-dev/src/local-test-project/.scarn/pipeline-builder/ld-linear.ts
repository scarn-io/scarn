/**
 * Linear chain: intake → analyze → summarize → done. Also the default
 * automation's `otherwise`, so a work item with no `demo` field lands here.
 */
import { definePipeline, succeed } from "@scarn/sdk/pipelines";
import { z } from "zod";
import { description } from "./shop";
import { analyze, intake, summarize } from "./steps";

const done = succeed("done");

export default definePipeline({
  key: "ld-linear",
  title: "Local dev: linear chain",
  input: z.object({ title: z.string(), description }),
  start: (run) =>
    intake({ title: run.input.title, description: run.input.description }),
  flow: [
    intake
      .settings({ title: "Read the report" })
      .next((r) => analyze({ report: r.result })),
    analyze
      .settings({ title: "Analyze severity" })
      .next((r) => summarize({ analysis: r.result })),
    summarize.settings({ title: "Write a summary" }).next(done),
  ],
});
