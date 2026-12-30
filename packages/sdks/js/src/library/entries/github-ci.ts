import { z } from "zod";
import {
  defineAutomation,
  onEvent,
  skip,
} from "../../automations/define-automation";
import { githubApp } from "../../connectors/connector-catalog";
import {
  all,
  any,
  equal,
  exists,
  type Condition,
} from "../../pipelines/conditions";
import { definePipeline, type Pipeline } from "../../pipelines/define-pipeline";
import { fail, succeed } from "../../pipelines/nodes";
import type { Ref } from "../../pipelines/ref-types";
import { defineLibraryEntry } from "../define-library-entry";
import {
  githubCiCompleteCheck,
  githubCiCreateCheck,
  githubCiRunCommands,
  githubCiRuntimeSchema,
} from "../github/ci-steps";

const NAME = "GitHub CI";

const nonEmptyStrings = z.tuple([z.string().min(1)], z.string().min(1));

const githubCiOptions = z.strictObject({
  /** Shell commands, run in order with `sh -e`; the first that fails fails the check. */
  commands: nonEmptyStrings,
  /** The check's name on GitHub; branch protection requires it by this name. */
  checkName: z.string().min(1).default("Scarn CI"),
  /** Run only for these branches. Omitted means every branch. */
  branches: nonEmptyStrings.optional(),
  /** Where the commands run. Defaults to the repo's devcontainer. */
  runtime: githubCiRuntimeSchema.default({ kind: "devcontainer" }),
  /** How long all the commands may take together; past it the check is `timed_out`. */
  timeoutSeconds: z.int().positive().default(3600),
});

const ciInput = z.object({
  owner: z.string(),
  repo: z.string(),
  sha: z.string(),
  branch: z.string().nullable(),
});

type Branches = z.output<typeof githubCiOptions>["branches"];

/** Each rule's own limit. Every run posts its own check: no key, so none replaces another. */
const CI_CONCURRENCY = { max: 3, waiting: 100 };

/** A branch to run CI for. A null branch is a push to a fork. */
function isCiBranch(branch: Ref<string | null>, branches: Branches): Condition {
  if (branches === undefined) return exists(branch);
  const [first, ...rest] = branches;
  return all(
    exists(branch),
    any(equal(branch, first), ...rest.map((name) => equal(branch, name))),
  );
}

/** Runs CI when GitHub asks for a commit's checks, or for all of them again. */
function checkSuiteRule(
  pipeline: Pipeline<z.output<typeof ciInput>>,
  branches: Branches,
) {
  return onEvent({
    key: "check-suite",
    event: githubApp.events.check_suite,
    concurrency: CI_CONCURRENCY,
    routes: [
      {
        when: (r) =>
          all(
            any(
              equal(r.event.payload.action, "requested"),
              equal(r.event.payload.action, "rerequested"),
            ),
            isCiBranch(r.event.payload.check_suite.head_branch, branches),
          ),
        to: (r) =>
          pipeline({
            owner: r.event.payload.repository.owner.login,
            repo: r.event.payload.repository.name,
            sha: r.event.payload.check_suite.head_sha,
            branch: r.event.payload.check_suite.head_branch,
          }),
      },
    ],
    otherwise: skip,
  });
}

/**
 * Runs CI again when someone re-runs this entry's check on GitHub. The run
 * creates a new check with the same name, which GitHub shows as the latest.
 */
function checkRunRule(
  pipeline: Pipeline<z.output<typeof ciInput>>,
  checkName: string,
  branches: Branches,
) {
  return onEvent({
    key: "check-run",
    event: githubApp.events.check_run,
    concurrency: CI_CONCURRENCY,
    routes: [
      {
        when: (r) =>
          all(
            equal(r.event.payload.action, "rerequested"),
            equal(r.event.payload.check_run.name, checkName),
            isCiBranch(
              r.event.payload.check_run.check_suite.head_branch,
              branches,
            ),
          ),
        to: (r) =>
          pipeline({
            owner: r.event.payload.repository.owner.login,
            repo: r.event.payload.repository.name,
            sha: r.event.payload.check_run.head_sha,
            branch: r.event.payload.check_run.check_suite.head_branch,
          }),
      },
    ],
    otherwise: skip,
  });
}

/** Runs a repo's CI commands on the project's workers and reports a GitHub check. */
export const githubCiEntry = defineLibraryEntry({
  publisher: "scarn",
  key: "github-ci",
  name: NAME,
  pitch:
    "Run your CI commands on your own workers for every push, and see the result as a check on GitHub.",
  descriptionMarkdown: `\
Starts on every push to a repo the project's GitHub App is installed on, and when someone re-runs this check, or all checks, on GitHub.

1. **Create check** adds the check to the commit, in progress and linked to the run.
2. **Run commands** checks out the commit and runs your \`commands\` in order, stopping at the first that fails.
3. **Complete check** marks the check passed, failed or timed out. A failed one shows the command and the end of its output.

The App needs the Checks: write permission. Pushes to forks don't run. For several separate checks, install this once per check, each with its own \`checkName\`.
`,
  tags: ["ci", "github"],
  defaultBaseKey: "github-ci",
  options: githubCiOptions,
  exampleOptions: { commands: ["bun install", "bun test"] },
  build: (options, { baseKey, key }) => {
    const createCheckStep = githubCiCreateCheck({
      key: key("create-check"),
      checkName: options.checkName,
    });
    const runCommandsStep = githubCiRunCommands({
      key: key("run-commands"),
      commands: options.commands,
      runtime: options.runtime,
    });
    const completeCheckStep = githubCiCompleteCheck({
      key: key("complete-check"),
    });

    const createCheck = createCheckStep.as("createCheck");
    const runCommands = runCommandsStep.as("runCommands");
    const completePassed = completeCheckStep.as("completePassed");
    const completeFailed = completeCheckStep.as("completeFailed");

    const pipeline = definePipeline({
      key: baseKey,
      title: NAME,
      input: ciInput,
      start: (run) =>
        createCheck({
          owner: run.input.owner,
          repo: run.input.repo,
          sha: run.input.sha,
        }),
      flow: (run) => [
        createCheck
          .settings({ title: "Create check" })
          .next(runCommands({ sha: run.input.sha })),
        runCommands
          .settings({
            title: "Run commands",
            timeoutSeconds: options.timeoutSeconds,
          })
          .catch(["Scarn.Timeout", "Scarn.HeartbeatTimeout"], (r) =>
            completeFailed({
              owner: run.input.owner,
              repo: run.input.repo,
              sha: run.input.sha,
              checkRunId: r.node(createCheck).result.checkRunId,
              conclusion: "timed_out",
              message: r.error.message,
            }),
          )
          .catch(["Scarn.All"], (r) =>
            completeFailed({
              owner: run.input.owner,
              repo: run.input.repo,
              sha: run.input.sha,
              checkRunId: r.node(createCheck).result.checkRunId,
              conclusion: "failure",
              message: r.error.message,
            }),
          )
          .next((r) =>
            completePassed({
              owner: run.input.owner,
              repo: run.input.repo,
              sha: run.input.sha,
              checkRunId: r.node(createCheck).result.checkRunId,
              conclusion: "success",
              message: r.result.summary,
            }),
          ),
        completePassed
          .settings({ title: "Report success" })
          .next(succeed("passed", undefined, { title: "Passed" })),
        completeFailed
          .settings({ title: "Report failure" })
          .next(fail("failed", { title: "Failed", cause: "CI failed" })),
      ],
    });

    return {
      steps: [createCheckStep, runCommandsStep, completeCheckStep],
      pipeline,
      automation: defineAutomation({
        key: baseKey,
        title: NAME,
        scope: "project",
        rules: [
          checkSuiteRule(pipeline, options.branches),
          checkRunRule(pipeline, options.checkName, options.branches),
        ],
      }),
    };
  },
});
