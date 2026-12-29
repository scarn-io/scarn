import { z } from "zod";
import { defineCodeStep } from "@scarn/sdk/steps";
import {
  decision,
  definePipeline,
  equal,
  each,
  fail,
  succeed,
} from "@scarn/sdk/pipelines";

const notRun = (): never => {
  throw new Error("fixture steps never run");
};

const reviewResult = z.object({
  approved: z.boolean(),
  confidence: z.number(),
  notes: z.string(),
});

export const planChanges = defineCodeStep({
  key: "plan-changes",
  name: "Plan changes",
  inputSchema: z.object({ request: z.string() }),
  resultSchema: z.object({
    files: z.array(z.string()),
    summary: z.string(),
    count: z.int(),
  }),
  fn: notRun,
});

export const editFile = defineCodeStep({
  key: "edit-file",
  name: "Edit file",
  inputSchema: z.object({ file: z.string(), planSummary: z.string() }),
  resultSchema: z.object({ path: z.string(), diff: z.string() }),
  fn: notRun,
});

export const reviewEdit = defineCodeStep({
  key: "review-edit",
  name: "Review edit",
  inputSchema: z.object({ path: z.string(), diff: z.string() }),
  resultSchema: reviewResult,
  fn: notRun,
});

export const openPr = defineCodeStep({
  key: "open-pr",
  name: "Open PR",
  inputSchema: z.object({
    request: z.string(),
    reviews: z.array(reviewResult),
  }),
  resultSchema: z.object({ url: z.string() }),
  fn: notRun,
});

const approveReviews = decision("approve-reviews", {
  input: z.object({ reviews: z.array(reviewResult) }),
  actions: {
    approve: { label: "Approve" },
    reject: { label: "Reject" },
  },
});
const done = succeed("done");
const changesRejected = fail("changes-rejected", { error: "ChangesRejected" });

export default definePipeline({
  key: "items-pipeline",
  start: planChanges({ request: "Rename the billing module to payments" }),
  flow: [
    planChanges.next((r) =>
      each(
        r.result.files,
        { maxConcurrency: 5, toleratedFailures: { count: 1 } },
        (file) => editFile({ file, planSummary: r.result.summary }),
      ),
    ),

    editFile.next((r) =>
      reviewEdit({ path: r.result.path, diff: r.result.diff }),
    ),

    reviewEdit.next((r) => approveReviews.partial({ reviews: [r.result] })),

    approveReviews.next({
      routes: [
        {
          when: (r) => equal(r.result.action, "approve"),
          to: (r) =>
            openPr({
              request: r.node(planChanges).input.request,
              reviews: r.input.reviews,
            }),
        },
      ],
      otherwise: changesRejected,
    }),

    openPr.next(done),
  ],
});
