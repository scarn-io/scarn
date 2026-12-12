import { z } from "zod";
import { defineStep } from "../../definitions/steps/define-step";
import { Features } from "../../definitions/steps/step-features";
import { Repo } from "../../definitions/steps/repo";
import { definePipeline } from "../../pipelines/define-pipeline";
import { decision, succeed } from "../../pipelines/nodes";
import { equal } from "../../pipelines/conditions";
import { defineLibraryEntry } from "../define-library-entry";
import { startOnLabel } from "./start-on-label";

const NAME = "Root-cause production errors";

/** Traces a new production error to the code, reproduces it and explains it. */
export const errorRootCauseEntry = defineLibraryEntry({
  publisher: "scarn",
  key: "error-root-cause",
  name: NAME,
  pitch:
    "When Sentry sees a new error, trace it to the code, reproduce it and explain why.",
  descriptionMarkdown: `\
Starts on every new issue labelled \`sentry\`.

1. **Trace error to code** finds the code behind the error and checks whether a work item already tracks it.
2. **Reproduce locally** recreates the state and inputs that lead to it.
3. **Write a failing test** writes a test that fails with the error.
4. Once you say so, **Root-cause report** explains what fails, why and how to fix it, and comments its summary on the issue.
`,
  tags: ["starter", "errors"],
  defaultBaseKey: "error-root-cause",
  options: z.object({}),
  exampleOptions: {},
  build: (_options, { baseKey, key }) => {
    const traceError = defineStep({
      key: key("trace-error"),
      name: "Trace error to code",
      description:
        "Finds the code behind a production error and checks whether it is already known.",
      agentPrompt: [
        "This work item reports a production error. Read its stack trace, breadcrumbs and any linked error-tracker event.",
        "Find the code the error comes from. Then search the project's open work items for one that already tracks the same error.",
        "Report whether the error is new, the file and line it comes from, and the work item that already tracks it if there is one.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      features: [Features.workItems.read({ scope: "project" })],
      result: z.object({
        isNew: z.boolean(),
        location: z.string(),
        existingWorkItem: z.string().nullable(),
      }),
    });
    const reproduceError = defineStep({
      key: key("reproduce-error"),
      name: "Reproduce locally",
      description: "Reproduces a production error locally.",
      agentPrompt: [
        "Reproduce the production error on this work item locally, starting from the code you traced it to.",
        "Recreate the state and inputs that lead to it. Report whether you reproduced it and how.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      result: z.object({ reproduced: z.boolean(), summary: z.string() }),
    });
    const failingTest = defineStep({
      key: key("write-error-failing-test"),
      name: "Write a failing test",
      description: "Writes a test that fails with the production error.",
      agentPrompt: [
        "Write an automated test that triggers the production error on this work item, following the repo's existing test conventions.",
        "Run it to confirm it fails with that error. Upload the test file as an artifact.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      result: z.object({ testFile: z.string(), summary: z.string() }),
    });
    const reportRootCause = defineStep({
      key: key("report-root-cause"),
      name: "Root-cause report",
      description: "Explains why a production error happens.",
      agentPrompt: [
        "Write a root-cause report for the production error on this work item: what fails, why, since when (the commit that introduced it, if you can find it) and how to fix it.",
        "Say plainly if you couldn't reproduce it and what you'd need to. Upload the report as root-cause.md and comment on the work item with its summary.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      features: [Features.workItems.comment({ scope: "self" })],
      result: z.object({ summary: z.string() }),
    });

    const trace = traceError.as("trace");
    const reproduce = reproduceError.as("reproduce");
    const test = failingTest.as("test");
    const report = reportRootCause.as("report");
    const review = decision("review", {
      actions: { post: { label: "Post it" }, skip: { label: "Skip" } },
    });
    const known = succeed("known", undefined, {
      title: "Link to existing issue",
    });
    const skipped = succeed("skipped", undefined, { title: "Not posted" });
    const done = succeed("done");

    const pipeline = definePipeline({
      key: baseKey,
      title: NAME,
      start: trace(),
      flow: [
        trace.settings({ title: "Trace error to code" }).next({
          routes: [
            {
              when: (r) => equal(r.result.isNew, true),
              to: reproduce(),
              label: "New error",
            },
          ],
          otherwise: { to: known, label: "Already known" },
        }),
        reproduce.settings({ title: "Reproduce locally" }).next({
          routes: [
            {
              when: (r) => equal(r.result.reproduced, true),
              to: test(),
              label: "Reproduced",
            },
          ],
          otherwise: { to: review(), label: "Couldn't" },
        }),
        test.settings({ title: "Write a failing test" }).next(review()),
        review.settings({ title: "Post the report?" }).next({
          routes: [
            {
              when: (r) => equal(r.result.action, "post"),
              to: report(),
              label: "Post it",
            },
          ],
          otherwise: { to: skipped, label: "Skip" },
        }),
        report.settings({ title: "Root-cause report" }).next(done),
      ],
    });

    return {
      steps: [traceError, reproduceError, failingTest, reportRootCause],
      pipeline,
      automation: startOnLabel(baseKey, "sentry", pipeline),
    };
  },
});
