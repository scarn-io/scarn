/**
 * `scarn/github-ci`'s compiled documents, run by the pipeline engine and the
 * automation rule evaluator.
 */
import { describe, expect } from "bun:test";
import { concurrentTest } from "tests/utils";
import {
  buildLibraryEntry,
  githubCiEntry,
  libraryBuildStepCatalog,
} from "@scarn/sdk/library";
import { automationDocumentSchema } from "@scarn/shared-core/automations";
import {
  resolveTargetArgs,
  selectTargets,
  type GitHubEventContext,
} from "@/pipeline-definitions/automation/application/automation-event-context";
import checkRunRerequested from "../../integrations/github-events/fixtures/webhooks/check-run-rerequested.json";
import checkRunRerequestedFork from "../../integrations/github-events/fixtures/webhooks/check-run-rerequested-fork.json";
import checkSuiteRequested from "../../integrations/github-events/fixtures/webhooks/check-suite-requested.json";
import checkSuiteRequestedFork from "../../integrations/github-events/fixtures/webhooks/check-suite-requested-fork.json";
import { RunSimulator } from "../../pipeline-executions/pipeline-run/unit/engine-harness";

const { head_sha: SHA } = checkSuiteRequested.check_suite;
const input = { owner: "acme", repo: "repo", sha: SHA, branch: "master" };

const build = (options: object = {}) =>
  buildLibraryEntry(githubCiEntry, {
    options: { ...githubCiEntry.exampleOptions, ...options },
  });

function startRun(): RunSimulator {
  const built = build();
  if (built.pipeline === undefined) throw new Error("expected a pipeline");
  return new RunSimulator(
    built.pipeline.document,
    libraryBuildStepCatalog(built),
    input,
  ).start();
}

describe("github-ci pipeline", () => {
  const conclusions = [
    ["Scarn.Timeout", "timed_out"],
    ["Scarn.HeartbeatTimeout", "timed_out"],
    ["Scarn.CommitNotFound", "failure"],
    ["Scarn.StepFailed", "failure"],
  ] as const;

  for (const [name, conclusion] of conclusions) {
    concurrentTest(`${name} is reported as ${conclusion}`, () => {
      const run = startRun();
      run.succeed("createCheck", { checkRunId: 4242 });
      run.fail("runCommands", { name, message: "what happened" });
      expect(run.open("completeFailed").input).toEqual({
        owner: "acme",
        repo: "repo",
        sha: SHA,
        checkRunId: 4242,
        conclusion,
        message: "what happened",
      });
      run.succeed("completeFailed", {});
      expect(run.trail()).toEqual([
        "createCheck:succeeded",
        "runCommands:failed",
        "completeFailed:succeeded",
        "failed:failed",
      ]);
      expect(run.state.run).toMatchObject({
        status: "failed",
        endNodeId: "failed",
      });
    });
  }

  concurrentTest("commands that pass are reported and end the run", () => {
    const run = startRun();
    expect(run.open("createCheck").input).toEqual({
      owner: "acme",
      repo: "repo",
      sha: SHA,
    });
    run.succeed("createCheck", { checkRunId: 4242 });
    expect(run.open("runCommands").input).toEqual({ sha: SHA });
    run.succeed("runCommands", { summary: "all good" });
    expect(run.open("completePassed").input).toMatchObject({
      checkRunId: 4242,
      conclusion: "success",
      message: "all good",
    });
    run.succeed("completePassed", {});
    expect(run.state.run).toMatchObject({
      status: "succeeded",
      endNodeId: "passed",
    });
  });

  concurrentTest("a check that can't be created fails the run", () => {
    const run = startRun();
    run.fail("createCheck", { message: "no Checks permission" });
    expect(run.trail()).toEqual(["createCheck:failed"]);
    expect(run.state.run).toMatchObject({
      status: "failed",
      endNodeId: null,
      error: { name: "Scarn.StepFailed", message: "no Checks permission" },
    });
  });
});

type GitHubCiEvent = "check_suite" | "check_run";
type Payload = GitHubEventContext["payload"] & { action: string };

/** What the entry's rule for `event` starts: each target's kind, key and input. */
function startedBy(
  event: GitHubCiEvent,
  payload: Payload,
  options: object = {},
) {
  const context: GitHubEventContext = {
    event: `integrations.github.${event}`,
    github: {
      event,
      action: payload.action,
      deliveryId: "delivery-1",
      repo: { id: 999, fullName: "acme/repo" },
    },
    payload,
  };
  const rules = automationDocumentSchema
    .parse(build(options).automation?.document)
    .rules.filter((rule) => rule.event === context.event);
  expect(rules).toHaveLength(1);
  return rules
    .flatMap((rule) => selectTargets(rule, context))
    .map((target) =>
      target.kind === "pipeline"
        ? {
            kind: target.kind,
            to: target.to,
            input: resolveTargetArgs(target.args, context),
          }
        : { kind: target.kind },
    );
}

const skipped = [{ kind: "skip" as const }];

describe("github-ci check-suite rule", () => {
  const started = [{ kind: "pipeline" as const, to: "github-ci", input }];

  for (const action of ["requested", "rerequested"]) {
    concurrentTest(`${action} starts CI on the suite's commit`, () => {
      expect(
        startedBy("check_suite", { ...checkSuiteRequested, action }),
      ).toEqual(started);
    });
  }

  concurrentTest("completed starts nothing", () => {
    expect(
      startedBy("check_suite", { ...checkSuiteRequested, action: "completed" }),
    ).toEqual(skipped);
  });

  concurrentTest("a push to a fork, with no branch, starts nothing", () => {
    expect(checkSuiteRequestedFork.check_suite.head_branch).toBeNull();
    expect(startedBy("check_suite", checkSuiteRequestedFork)).toEqual(skipped);
    expect(
      startedBy("check_suite", checkSuiteRequestedFork, {
        branches: ["master"],
      }),
    ).toEqual(skipped);
  });

  concurrentTest("with branches, only those start CI", () => {
    expect(
      startedBy("check_suite", checkSuiteRequested, {
        branches: ["release", "master"],
      }),
    ).toEqual(started);
    expect(
      startedBy("check_suite", checkSuiteRequested, { branches: ["release"] }),
    ).toEqual(skipped);
  });
});

describe("github-ci check-run rule", () => {
  const { check_run: checkRun } = checkRunRerequested;
  const checkName = checkRun.name;
  const started = [
    {
      kind: "pipeline" as const,
      to: "github-ci",
      input: {
        owner: "acme",
        repo: "repo",
        sha: "d6fde92930d4715a2b49857d24b940956b26d2d3",
        branch: "master",
      },
    },
  ];

  /** The re-run delivery with its check run's fields replaced. */
  const rerunOf = (fields: { name: string }): Payload => ({
    ...checkRunRerequested,
    check_run: { ...checkRun, ...fields },
  });

  concurrentTest("re-running the entry's check starts CI on its commit", () => {
    expect(startedBy("check_run", checkRunRerequested, { checkName })).toEqual(
      started,
    );
  });

  concurrentTest("re-running a check with another name starts nothing", () => {
    expect(startedBy("check_run", checkRunRerequested)).toEqual(skipped);
    expect(
      startedBy("check_run", rerunOf({ name: "Scarn CI" }), { checkName }),
    ).toEqual(skipped);
  });

  concurrentTest("without a checkName, the default name is matched", () => {
    expect(startedBy("check_run", rerunOf({ name: "Scarn CI" }))).toEqual(
      started,
    );
  });

  concurrentTest("two installs each react only to their own check", () => {
    for (const [own, other] of [
      ["Lint", "Unit tests"],
      ["Unit tests", "Lint"],
    ] as const) {
      const install = { checkName: own };
      expect(startedBy("check_run", rerunOf({ name: own }), install)).toEqual(
        started,
      );
      expect(startedBy("check_run", rerunOf({ name: other }), install)).toEqual(
        skipped,
      );
    }
  });

  for (const action of ["created", "completed", "requested_action"]) {
    concurrentTest(`${action} starts nothing`, () => {
      expect(
        startedBy(
          "check_run",
          { ...checkRunRerequested, action },
          { checkName },
        ),
      ).toEqual(skipped);
    });
  }

  concurrentTest("a fork's check, with no branch, starts nothing", () => {
    expect(
      checkRunRerequestedFork.check_run.check_suite.head_branch,
    ).toBeNull();
    for (const options of [
      { checkName },
      { checkName, branches: ["master"] },
    ]) {
      expect(startedBy("check_run", checkRunRerequestedFork, options)).toEqual(
        skipped,
      );
    }
  });

  concurrentTest("a payload without the suite or its branch is skipped", () => {
    const { check_suite: suite, ...withoutSuite } = checkRun;
    const withoutBranch = { id: suite.id, head_sha: suite.head_sha };
    for (const check_run of [
      withoutSuite,
      { ...checkRun, check_suite: null },
      { ...checkRun, check_suite: withoutBranch },
    ]) {
      const payload = { ...checkRunRerequested, check_run };
      for (const options of [
        { checkName },
        { checkName, branches: ["master"] },
      ]) {
        expect(startedBy("check_run", payload, options)).toEqual(skipped);
      }
    }
  });

  concurrentTest("with branches, only those start CI", () => {
    expect(
      startedBy("check_run", checkRunRerequested, {
        checkName,
        branches: ["release", "master"],
      }),
    ).toEqual(started);
    expect(
      startedBy("check_run", checkRunRerequested, {
        checkName,
        branches: ["release"],
      }),
    ).toEqual(skipped);
  });
});
