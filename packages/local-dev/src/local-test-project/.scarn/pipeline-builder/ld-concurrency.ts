/**
 * Concurrency groups: `plan-change` fans out to `write-change` and
 * `write-change-test`, which share the per-work-item `branch` group, so on
 * one work item they take turns (one runs, the other shows Waiting for
 * slot). `write-change-test` also has its own limit, so it waits for both.
 * Both merge into `deploy-preview`, limited to one in the whole project with
 * one waiting. Seed three items and the third preview usually arrives with
 * no room: the step fails with `Scarn.ConcurrencyGroupFull`, caught into
 * `skip-preview`. The input's `holdSeconds` (bound from the work item's
 * `holdSeconds` field by the default automation) sets how long each step
 * holds its place.
 */
import { definePipeline, succeed } from "@scarn/sdk/pipelines";
import { z } from "zod";
import {
  deployPreview,
  planChange,
  skipPreview,
  writeChange,
  writeChangeTest,
} from "./concurrency-steps";

const deployed = succeed("deployed");
const previewSkipped = succeed("preview-skipped");

export default definePipeline({
  key: "ld-concurrency",
  title: "Local dev: concurrency groups",
  input: z.object({ title: z.string(), holdSeconds: z.number().optional() }),
  start: (run) =>
    planChange({
      title: run.input.title,
      holdSeconds: run.input.holdSeconds,
    }),
  flow: [
    planChange.settings({ title: "Plan the change" }).next({
      match: "all",
      routes: [
        { to: (r) => writeChange({ holdSeconds: r.result.holdSeconds }) },
        { to: (r) => writeChangeTest({ holdSeconds: r.result.holdSeconds }) },
      ],
    }),
    writeChange
      .settings({ title: "Write the change" })
      .next((r) => deployPreview.partial({ change: r.result })),
    writeChangeTest.settings({ title: "Write a test" }).next((r) =>
      deployPreview.partial({
        test: r.result,
        holdSeconds: r.input.holdSeconds,
      }),
    ),
    deployPreview
      .settings({ title: "Deploy a preview" })
      .catch(["Scarn.ConcurrencyGroupFull"], (r) =>
        skipPreview({ errorName: r.error.name, message: r.error.message }),
      )
      .next(deployed),
    skipPreview.settings({ title: "Skip the preview" }).next(previewSkipped),
  ],
});
