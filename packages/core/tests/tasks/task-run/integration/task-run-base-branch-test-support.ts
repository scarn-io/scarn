import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";

/**
 * A pipeline whose `entry` step fans out one `lane` visit per item of its
 * `result.items`, and whose `after` step merges the lanes partially.
 */
export const fanOutMergeDocument = (stepKey: string): PipelineDocument => ({
  schemaVersion: 1,
  key: `base-branch-lanes-${crypto.randomUUID()}`,
  start: { to: "entry" },
  nodes: {
    entry: {
      kind: "step",
      step: stepKey,
      next: {
        routes: [
          {
            to: "lane",
            each: { over: "result.items" },
            args: { item: "item" },
          },
        ],
      },
    },
    lane: {
      kind: "step",
      step: stepKey,
      next: {
        routes: [{ to: "after", partial: true }],
      },
    },
    after: {
      kind: "step",
      step: stepKey,
      next: {
        routes: [{ to: "done" }],
      },
    },
    done: { kind: "succeed" },
  },
});
