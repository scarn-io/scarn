import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type {
  RunActionClient,
  RunVisit,
  RunWithVisits,
} from "@scarn/shared-core";
import {
  makePipelineDefinition,
  makeRunDetail,
  makeRunVisit,
  makeSentVisitMessage,
} from "@scarn/shared-core/testing";
import { createRunsCommand } from "../src/commands/runs";
import { CliError } from "../src/lib/cli-error";
import {
  fail,
  fakeIo,
  ok,
  rejection,
  runAction,
  unusedReads,
  type FakeIo,
} from "./action-harness";

setDefaultTimeout(15_000);

const RUN_ID = "0196a000-0000-7000-8000-0000000000bb";

const visit = (
  id: string,
  nodeId: string,
  status: RunVisit["status"],
  createdAt: string,
) => makeRunVisit({ id, nodeId, status, createdAt });

const baseRun: RunWithVisits = makeRunDetail({
  id: RUN_ID,
  workItemId: "0196a000-0000-7000-8000-0000000000aa",
  workItemTitle: "Fix login",
  pipelineDefinitionId: "0196a000-0000-7000-8000-0000000000d1",
  pipelineDefinitionVersionId: "0196a000-0000-7000-8000-0000000000d2",
  runStatus: "failed",
  status: "failed",
  attemptNumber: 3,
  visits: [
    visit("v-build-1", "build", "failed", "2026-01-01T00:00:00.000Z"),
    visit("v-build-2", "build", "failed", "2026-01-02T00:00:00.000Z"),
    visit("v-lint-1", "lint", "failed", "2026-01-03T00:00:00.000Z"),
    visit("v-test-1", "test", "succeeded", "2026-01-04T00:00:00.000Z"),
  ],
});

type Calls = {
  reruns: string[];
  messages: { visitId: string; body: string }[];
  cancels: string[];
  answers: { questionId: string; body: string }[];
};

type Overrides = Partial<RunActionClient["pipelineExecutions"]>;

function setup(io: FakeIo, overrides: Overrides = {}) {
  const calls: Calls = { reruns: [], messages: [], cancels: [], answers: [] };
  const client: RunActionClient = {
    pipelineExecutions: {
      getPipelineExecution: () => ok(baseRun),
      rerunPipelineExecutionVisit: ({ path }) => {
        calls.reruns.push(path.visitId);
        return ok({
          ...baseRun,
          attemptNumber: 7,
          visits: [
            ...baseRun.visits,
            visit(`new-${path.visitId}`, "build", "active", "2026-02-01"),
          ],
        });
      },
      sendVisitMessage: ({ path, body }) => {
        calls.messages.push({ visitId: path.visitId, body: body.body });
        return ok(
          makeSentVisitMessage({
            id: "msg-1",
            taskRunId: "task-run-9",
            body: body.body,
          }),
        );
      },
      cancelPipelineExecution: ({ path }) => {
        calls.cancels.push(path.pipelineExecutionId);
        return ok({ ...baseRun, status: "cancelled" });
      },
      answerQuestion: ({ path, body }) => {
        calls.answers.push({ questionId: path.questionId, body: body.body });
        return ok({
          questionId: path.questionId,
          pipelineExecutionId: path.pipelineExecutionId,
          body: body.body,
          commentId: null,
        });
      },
      overrulePipelineExecutionRoute: () =>
        Promise.reject(new Error("overrule is not under test")),
      ...overrides,
    },
    pipelineDefinitions: {
      getPipelineDefinition: ({ path }) =>
        ok(
          makePipelineDefinition({
            id: path.pipelineDefinitionId,
            key: "nightly",
            name: "Nightly sweep",
          }),
        ),
      listPipelineDefinitionVersions: () =>
        Promise.reject(new Error("pipeline reads are not under test")),
      getPipelineDefinitionVersion: () =>
        Promise.reject(new Error("pipeline reads are not under test")),
    },
  };
  const command = createRunsCommand(unusedReads, {
    connect: () => Promise.resolve({ client }),
    io,
  });
  return {
    calls,
    run: (args: readonly string[]) => runAction(command, ["runs", ...args]),
  };
}

describe("scarn runs rerun", () => {
  test("--step reruns the latest visit after confirming", async () => {
    const io = fakeIo({ answer: true });
    const { calls, run } = setup(io);

    const stdout = await run(["rerun", RUN_ID, "--step", "build"]);

    expect(calls.reruns).toEqual(["v-build-2"]);
    expect(io.asked).toEqual([
      `Rerun step "build" attempt 2 (visit v-build-2, failed) of pipeline run ${RUN_ID}? This starts run attempt 4 and supersedes every visit downstream of the step.`,
    ]);
    expect(stdout).toContain(
      'Started run attempt 7: reran step "build" attempt 2 (visit v-build-2, failed) → new visit new-v-build-2',
    );
    expect(stdout).toContain(`→ scarn runs thread ${RUN_ID} --step build`);
  });

  test("declining at the prompt reruns nothing", async () => {
    const { calls, run } = setup(fakeIo({ answer: false }));

    expect(await run(["rerun", RUN_ID, "--step", "build"])).toBe("");
    expect(calls.reruns).toEqual([]);
  });

  test("off a TTY without --yes it refuses with confirmation_required", async () => {
    const io = fakeIo();
    io.confirm = () =>
      Promise.reject(new CliError("confirmation_required", "pass --yes"));
    const { calls, run } = setup(io);

    const error = await rejection(run(["rerun", RUN_ID, "--step", "build"]));

    expect(error).toBeInstanceOf(CliError);
    expect((error as CliError).code).toBe("confirmation_required");
    expect(calls.reruns).toEqual([]);
  });

  test("--json prints the returned run and nothing else", async () => {
    const { run } = setup(fakeIo());

    const stdout = await run([
      "rerun",
      RUN_ID,
      "--step",
      "build",
      "--yes",
      "--json",
    ]);

    expect(JSON.parse(stdout)).toMatchObject({ id: RUN_ID, attemptNumber: 7 });
  });

  test("--failed reruns the run's one failed step", async () => {
    const io = fakeIo({ answer: true });
    const { calls, run } = setup(io, {
      getPipelineExecution: () =>
        ok({
          ...baseRun,
          visits: baseRun.visits.filter((v) => v.nodeId !== "build"),
        }),
    });

    const stdout = await run(["rerun", RUN_ID, "--failed"]);

    expect(io.asked[0]).toContain('step "lint" attempt 1 (visit v-lint-1');
    expect(calls.reruns).toEqual(["v-lint-1"]);
    expect(stdout).toContain("Started run attempt 7");
    expect(stdout).toContain(`→ scarn runs thread ${RUN_ID} --step lint`);
  });

  test("--failed with several failed visits lists their commands and reruns nothing", async () => {
    const io = fakeIo();
    const { calls, run } = setup(io);

    const error = await rejection(run(["rerun", RUN_ID, "--failed", "--yes"]));

    expect((error as CliError).code).toBe("action_rejected");
    expect(error.message).toBe(
      [
        `--failed can rerun only one failed step for now, and pipeline run ${RUN_ID} has 3. Rerun one of them with --step:`,
        `  scarn runs rerun ${RUN_ID} --step build --attempt 1`,
        `  scarn runs rerun ${RUN_ID} --step build --attempt 2`,
        `  scarn runs rerun ${RUN_ID} --step lint`,
      ].join("\n"),
    );
    expect(io.asked).toEqual([]);
    expect(calls.reruns).toEqual([]);
  });

  test("a run that hasn't settled is action_rejected with the API's sentence", async () => {
    const detail = "the run is active; it must finish or be cancelled first";
    const { run } = setup(fakeIo(), {
      rerunPipelineExecutionVisit: () => fail(422, detail),
    });

    const error = await rejection(
      run(["rerun", RUN_ID, "--step", "lint", "--yes"]),
    );

    expect((error as CliError).code).toBe("action_rejected");
    expect(error.message).toBe(
      `Could not rerun step "lint" (visit v-lint-1): ${detail}`,
    );
  });

  test("needs exactly one of --step or --failed", async () => {
    const { run } = setup(fakeIo());

    for (const args of [
      ["rerun", RUN_ID],
      ["rerun", RUN_ID, "--step", "build", "--failed"],
    ]) {
      const error = await rejection(run(args));
      expect((error as CliError).code).toBe("invalid_usage");
    }
  });

  test("an unknown step is action_not_found", async () => {
    const { run } = setup(fakeIo());

    const error = await rejection(
      run(["rerun", RUN_ID, "--step", "deploy", "--yes"]),
    );

    expect((error as CliError).code).toBe("action_not_found");
    expect(error.message).toContain('Step "deploy" has no visits');
  });

  test("a 409 from the API is action_conflict with its detail", async () => {
    const { run } = setup(fakeIo(), {
      rerunPipelineExecutionVisit: () => fail(409, "The run is still active."),
    });

    const error = await rejection(
      run(["rerun", RUN_ID, "--step", "lint", "--yes"]),
    );

    expect((error as CliError).code).toBe("action_conflict");
    expect(error.message).toBe(
      'Could not rerun step "lint" (visit v-lint-1): The run is still active.',
    );
  });

  test("a missing run is action_not_found", async () => {
    const { run } = setup(fakeIo(), {
      getPipelineExecution: () => fail(404, "nope"),
    });

    const error = await rejection(
      run(["rerun", RUN_ID, "--step", "lint", "--yes"]),
    );

    expect((error as CliError).code).toBe("action_not_found");
    expect(error.message).toBe(`Pipeline run ${RUN_ID} not found.`);
  });
});

describe("scarn runs message", () => {
  test("sends the body without asking and hints at the thread and new Task", async () => {
    const io = fakeIo();
    const { calls, run } = setup(io);

    const stdout = await run([
      "message",
      RUN_ID,
      "--step",
      "build",
      "--attempt",
      "1",
      "--body",
      "Try again with the cache cleared.",
    ]);

    expect(io.asked).toEqual([]);
    expect(calls.messages).toEqual([
      { visitId: "v-build-1", body: "Try again with the cache cleared." },
    ]);
    expect(stdout).toContain("Sent message msg-1");
    expect(stdout).toContain(`→ scarn runs thread ${RUN_ID} --step build`);
  });

  test("--body @file and --body - read the file and stdin", async () => {
    const io = fakeIo({
      files: { "note.md": "From a file\n" },
      stdin: "Piped",
    });
    const { calls, run } = setup(io);

    await run(["message", RUN_ID, "--step", "lint", "--body", "@note.md"]);
    await run(["message", RUN_ID, "--step", "lint", "--body", "-"]);

    expect(calls.messages.map((message) => message.body)).toEqual([
      "From a file",
      "Piped",
    ]);
  });

  test("an unreadable --body file is body_unreadable", async () => {
    const { calls, run } = setup(fakeIo());

    const error = await rejection(
      run(["message", RUN_ID, "--step", "lint", "--body", "@missing.md"]),
    );

    expect((error as CliError).code).toBe("body_unreadable");
    expect(calls.messages).toEqual([]);
  });

  test("a 422 from the API is action_rejected", async () => {
    const { run } = setup(fakeIo(), {
      sendVisitMessage: () => fail(422, "Code steps don't accept messages."),
    });

    const error = await rejection(
      run(["message", RUN_ID, "--step", "lint", "--body", "hi"]),
    );

    expect((error as CliError).code).toBe("action_rejected");
    expect(error.message).toContain("Code steps don't accept messages.");
  });
});

describe("scarn runs cancel", () => {
  test("confirms, cancels and prints the --json body", async () => {
    const io = fakeIo({ answer: true });
    const { calls, run } = setup(io);

    const stdout = await run(["cancel", RUN_ID, "--json"]);

    expect(io.asked[0]).toBe(
      `Cancel pipeline run ${RUN_ID} (failed) of "Fix login"?`,
    );
    expect(calls.cancels).toEqual([RUN_ID]);
    expect((JSON.parse(stdout) as { status: string }).status).toBe("cancelled");
  });

  test("names a run with no work item by its pipeline and hints at its runs", async () => {
    const io = fakeIo({ answer: true });
    const unattached = { ...baseRun, workItemId: null, workItemTitle: null };
    const { run } = setup(io, {
      getPipelineExecution: () => ok(unattached),
      cancelPipelineExecution: () =>
        ok({ ...unattached, status: "cancelled" as const }),
    });

    const stdout = await run(["cancel", RUN_ID]);

    expect(io.asked[0]).toBe(
      `Cancel pipeline run ${RUN_ID} (failed) of "Nightly sweep"?`,
    );
    expect(stdout).toContain(
      `scarn runs list --pipeline ${baseRun.pipelineDefinitionId}`,
    );
  });

  test("declining cancels nothing", async () => {
    const { calls, run } = setup(fakeIo({ answer: false }));

    await run(["cancel", RUN_ID]);

    expect(calls.cancels).toEqual([]);
  });
});

describe("scarn runs answer", () => {
  const waitingRun: RunWithVisits = {
    ...baseRun,
    status: "waiting",
    visits: [
      {
        ...visit("v-ask-1", "ask", "waiting", "2026-01-05T00:00:00.000Z"),
        nodeKind: "wait",
        questions: [
          {
            questionId: "q-open",
            commentId: null,
            status: "open",
            body: "Which browser?",
            answerBody: null,
          },
          {
            questionId: "q-done",
            commentId: null,
            status: "answered",
            body: "Which OS?",
            answerBody: "macOS",
          },
        ],
      },
    ],
  };

  test("answers the run's open question without a work item", async () => {
    const { calls, run } = setup(fakeIo(), {
      getPipelineExecution: () => ok(waitingRun),
    });

    const stdout = await run(["answer", RUN_ID, "q-open", "--body", "Firefox"]);

    expect(calls.answers).toEqual([{ questionId: "q-open", body: "Firefox" }]);
    expect(stdout).toContain(
      `Answered question q-open; pipeline run ${RUN_ID} resumes.`,
    );
  });

  test("an answered question is action_conflict, without calling the API", async () => {
    const { calls, run } = setup(fakeIo(), {
      getPipelineExecution: () => ok(waitingRun),
    });

    const error = await rejection(
      run(["answer", RUN_ID, "q-done", "--body", "hi"]),
    );

    expect((error as CliError).code).toBe("action_conflict");
    expect(calls.answers).toEqual([]);
  });
});
