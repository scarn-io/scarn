import { z } from "zod";
import { defineStep } from "../../definitions/steps/define-step";
import { Features } from "../../definitions/steps/step-features";
import { Repo } from "../../definitions/steps/repo";
import { definePipeline } from "../../pipelines/define-pipeline";
import { decision, reply, succeed } from "../../pipelines/nodes";
import { equal, greaterThanInclusive } from "../../pipelines/conditions";
import { defineLibraryEntry } from "../define-library-entry";
import { startOnLabel } from "./start-on-label";

const NAME = "Reproduce incoming bugs";

/** Every new bug gets checked, reproduced and handed back with a failing test. */
export const bugReproEntry = defineLibraryEntry({
  publisher: "scarn",
  key: "bug-repro",
  name: NAME,
  pitch:
    "Every new bug gets checked, reproduced in your app and handed back with a trace and a failing test.",
  descriptionMarkdown: `\
Starts on every new issue labelled \`bug\`.

1. **Check report quality** scores how reproducible the report is. When it's too thin, it asks the reporter for what's missing and checks again on their reply.
2. **Investigate & reproduce** reproduces the bug in the running app, with a trace and screenshots.
3. **Write a failing test** writes a test that fails because of the bug.
4. Once you say so, **Propose a fix** comments the evidence and a fix on the issue.
`,
  tags: ["starter", "bugs"],
  defaultBaseKey: "bug-repro",
  options: z.object({}),
  exampleOptions: {},
  build: (_options, { baseKey, key }) => {
    const evaluate = defineStep({
      key: key("evaluate-bug-report"),
      name: "Check report quality",
      description:
        "Scores how reproducible a bug report is and lists what's missing.",
      agentPrompt: [
        "Read the bug report on this work item and its comments.",
        "Score from 0 to 10 how well someone could reproduce it from the report alone: steps, expected and actual behaviour, environment (browser, OS, version), and any error messages or screenshots.",
        "List the questions you would ask the reporter to fill the gaps, most important first. Leave the list empty when nothing is missing.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      result: z.object({
        score: z.int().min(0).max(10),
        missingDetails: z.array(z.string()),
      }),
    });
    const reproduce = defineStep({
      key: key("reproduce-bug"),
      name: "Investigate & reproduce",
      description: "Reproduces the reported bug in the running app.",
      agentPrompt: [
        "Reproduce the bug reported on this work item in the app.",
        "Start the app, follow the report's steps and record what happens. Capture a browser trace and screenshots of the failure where you can, and upload them as artifacts.",
        "Then look for the cause in the code. Report whether you reproduced it, the exact steps that do, and where in the code it goes wrong.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      result: z.object({
        reproduced: z.boolean(),
        steps: z.array(z.string()),
        summary: z.string(),
      }),
    });
    const failingTest = defineStep({
      key: key("write-bug-failing-test"),
      name: "Write a failing test",
      description: "Writes a test that fails because of the bug.",
      agentPrompt: [
        "Write an automated test that reproduces the bug on this work item and fails because of it, following the repo's existing test conventions.",
        "Run it to confirm it fails for the reported reason, not for an unrelated one. Upload the test file as an artifact.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      result: z.object({ testFile: z.string(), summary: z.string() }),
    });
    const proposeFix = defineStep({
      key: key("propose-bug-fix"),
      name: "Propose a fix",
      description: "Proposes a fix and posts the evidence on the work item.",
      agentPrompt: [
        "Propose the smallest fix that makes the failing test for this work item's bug pass without breaking other tests.",
        "Comment on the work item with what was reproduced, the root cause, the failing test and the proposed fix as a diff. Upload the diff as an artifact.",
      ].join("\n\n"),
      repo: Repo.readOnly(),
      features: [Features.workItems.comment({ scope: "self" })],
      result: z.object({ summary: z.string() }),
    });

    const quality = evaluate.as("quality");
    const reproduceNode = reproduce.as("reproduce");
    const test = failingTest.as("test");
    const fix = proposeFix.as("fix");
    const askReporter = reply("reply");
    const review = decision("review", {
      actions: { post: { label: "Post it" }, skip: { label: "Skip" } },
    });
    const notReproduced = succeed("notReproduced", undefined, {
      title: "Couldn't reproduce",
    });
    const skipped = succeed("skipped", undefined, { title: "Not posted" });
    const done = succeed("done", undefined, { title: "Evidence on the issue" });

    const pipeline = definePipeline({
      key: baseKey,
      title: NAME,
      start: quality(),
      flow: [
        quality.settings({ title: "Check report quality", maxRuns: 3 }).next({
          routes: [
            {
              when: (r) => greaterThanInclusive(r.result.score, 6),
              to: reproduceNode(),
              label: "Enough detail",
            },
          ],
          otherwise: {
            to: (r) => askReporter({ questions: r.result.missingDetails }),
            label: "Too thin",
          },
        }),
        askReporter
          .settings({ title: "Ask the reporter" })
          .next(() => quality()),
        reproduceNode.settings({ title: "Investigate & reproduce" }).next({
          routes: [
            {
              when: (r) => equal(r.result.reproduced, true),
              to: test(),
              label: "Reproduced",
            },
          ],
          otherwise: { to: notReproduced, label: "Couldn't" },
        }),
        test.settings({ title: "Write a failing test" }).next(review()),
        review.settings({ title: "Post the fix proposal?" }).next({
          routes: [
            {
              when: (r) => equal(r.result.action, "post"),
              to: fix(),
              label: "Post it",
            },
          ],
          otherwise: { to: skipped, label: "Skip" },
        }),
        fix.settings({ title: "Propose a fix" }).next(done),
      ],
    });

    return {
      steps: [evaluate, reproduce, failingTest, proposeFix],
      pipeline,
      automation: startOnLabel(baseKey, "bug", pipeline),
    };
  },
});
