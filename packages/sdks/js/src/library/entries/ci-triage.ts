import { z } from "zod";
import { defineStep } from "../../definitions/steps/define-step";
import { Features } from "../../definitions/steps/step-features";
import { Repo } from "../../definitions/steps/repo";
import { definePipeline } from "../../pipelines/define-pipeline";
import { decision, succeed } from "../../pipelines/nodes";
import { equal } from "../../pipelines/conditions";
import { defineLibraryEntry } from "../define-library-entry";
import { startOnLabel } from "./start-on-label";

const NAME = "Triage CI failures";

/**
 * Starts from a work item labelled `ci-failure` rather than waiting on CI
 * itself, which automations can't do yet.
 */
export const ciTriageEntry = defineLibraryEntry({
  publisher: "scarn",
  key: "ci-triage",
  name: NAME,
  pitch:
    "On a red build, decide flaky vs. real, find the breaking commit and, once you say so, push a fix branch.",
  descriptionMarkdown: `\
Starts on every new issue labelled \`ci-failure\`.

1. **Flaky or real?** re-runs the failing tests and decides whether the failure is flaky.
2. A flaky failure, once you say so, gets **Label & quarantine test**: the issue is labelled \`flaky\` with how to quarantine the tests.
3. A real one gets **Find breaking commit**, which bisects to the commit that broke the build.
4. Once you say so, **Push fix branch** pushes the smallest fix on a new branch.
`,
  tags: ["starter", "ci"],
  defaultBaseKey: "ci-triage",
  options: z.object({}),
  exampleOptions: {},
  build: (_options, { baseKey, key }) => {
    const classifyFailure = defineStep({
      key: key("classify-ci-failure"),
      name: "Flaky or real?",
      description: "Decides whether a CI failure is flaky or a real break.",
      agentPrompt: [
        "This work item reports a failed CI build. Read the failing job's logs and the tests that failed.",
        "Re-run the failing tests a few times on the same commit. Decide whether the failure is flaky (passes on some runs, or fails for reasons outside the code such as timeouts or network) or real.",
        "Report your verdict, the failing tests and the evidence for it.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      result: z.object({
        flaky: z.boolean(),
        failingTests: z.array(z.string()),
        evidence: z.string(),
      }),
    });
    const quarantineTest = defineStep({
      key: key("quarantine-flaky-test"),
      name: "Label & quarantine test",
      description: "Marks a flaky CI failure and records how to quarantine it.",
      agentPrompt:
        "The CI failure on this work item is flaky. Label the work item `flaky` and comment with the failing tests, the evidence that they are flaky and how to quarantine them in this repo's test setup.",
      repo: Repo.readOnly(),
      features: [
        Features.workItems.comment({ scope: "self" }),
        Features.workItems.label({ scope: "self", labels: ["flaky"] }),
      ],
      result: z.object({ summary: z.string() }),
    });
    const findBreakingCommit = defineStep({
      key: key("find-breaking-commit"),
      name: "Find breaking commit",
      description: "Bisects to the commit that broke CI.",
      agentPrompt: [
        "The CI failure on this work item is real. Bisect the commits since the last green build to find the one that broke it.",
        "Report the breaking commit and why it breaks the failing tests.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      result: z.object({ commit: z.string(), summary: z.string() }),
    });
    const pushFix = defineStep({
      key: key("push-ci-fix"),
      name: "Push fix branch",
      description: "Fixes a CI break on a new branch.",
      agentPrompt: [
        "Fix the CI break on this work item, starting from the breaking commit you found. Make the smallest change that makes the failing tests pass without breaking others.",
        "Push it on a new branch and comment on the work item with the branch name, the cause and the fix.",
      ].join("\n\n"),
      features: [Features.workItems.comment({ scope: "self" })],
      result: z.object({ branch: z.string(), summary: z.string() }),
    });

    const classify = classifyFailure.as("classify");
    const quarantine = quarantineTest.as("quarantine");
    const bisect = findBreakingCommit.as("bisect");
    const fix = pushFix.as("fix");
    const confirmFlaky = decision("confirmFlaky", {
      actions: { label: { label: "Label it" }, skip: { label: "Skip" } },
    });
    const review = decision("review", {
      actions: { fix: { label: "Push a fix" }, skip: { label: "Skip" } },
    });
    const skipped = succeed("skipped", undefined, { title: "Skipped" });
    const done = succeed("done");

    const pipeline = definePipeline({
      key: baseKey,
      title: NAME,
      start: classify(),
      flow: [
        classify.settings({ title: "Flaky or real?" }).next({
          routes: [
            {
              when: (r) => equal(r.result.flaky, true),
              to: confirmFlaky(),
              label: "Flaky",
            },
          ],
          otherwise: { to: bisect(), label: "Real" },
        }),
        confirmFlaky.settings({ title: "Label as flaky?" }).next({
          routes: [
            {
              when: (r) => equal(r.result.action, "label"),
              to: quarantine(),
              label: "Label it",
            },
          ],
          otherwise: { to: skipped, label: "Skip" },
        }),
        quarantine.settings({ title: "Label & quarantine test" }).next(done),
        bisect.settings({ title: "Find breaking commit" }).next(review()),
        review.settings({ title: "Push a fix branch?" }).next({
          routes: [
            {
              when: (r) => equal(r.result.action, "fix"),
              to: fix(),
              label: "Push a fix",
            },
          ],
          otherwise: { to: skipped, label: "Skip" },
        }),
        fix.settings({ title: "Push fix branch" }).next(done),
      ],
    });

    return {
      steps: [classifyFailure, quarantineTest, findBreakingCommit, pushFix],
      pipeline,
      automation: startOnLabel(baseKey, "ci-failure", pipeline),
    };
  },
});
