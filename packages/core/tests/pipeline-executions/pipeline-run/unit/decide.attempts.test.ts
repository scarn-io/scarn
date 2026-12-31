import { describe, expect, test } from "bun:test";
import type { RunAttemptKind } from "@/pipeline-executions/pipeline-run/contracts/pipeline-run-attempt";
import { summarizeOverrule } from "@/pipeline-executions/pipeline-run/domain/engine/summarize-overrule";
import { RunSimulator } from "./engine-harness";
import { bugPipeline, bugSteps } from "./engine-fixtures";
import {
  evaluation,
  confident,
  cancel,
  firstVisit,
  startsOf,
  failedReproduction,
  atSummarise,
} from "./engine-fixtures-attempts";
import {
  refusal,
  reproductionPipeline,
  reproductionSteps,
} from "./engine-fixtures-overrule";
import {
  classifiedRun,
  finishedTriage,
  OTHERWISE,
  route,
} from "./engine-fixtures-overrule-all";

const vague = { ...evaluation, quality: 0.05, missingDetails: ["Which?"] };

/** The visits attempt `number` shows. */
const shownIn = (run: RunSimulator, number: number) =>
  run.state.visits.filter(
    (visit) =>
      visit.attemptNumber <= number &&
      (visit.status !== "superseded" ||
        (visit.supersededInAttempt ?? 0) > number),
  );

describe("decide: what starts an attempt", () => {
  test("a rerun, a steer and an overrule each start one", () => {
    for (const [kind, userId, act] of [
      ["rerun", "rerunner", (run, id) => run.rerun(id)],
      ["steer", "rerunner", (run, id) => run.rerun(id, "look at the logs")],
      ["overrule", "overruler", (run, id) => run.overrule(id, [OTHERWISE])],
    ] satisfies [
      RunAttemptKind,
      string,
      (run: RunSimulator, visitId: string) => unknown,
    ][]) {
      const { run, visitId } = failedReproduction();
      act(run, visitId);
      expect(run.last.commands[0]?.type).toBe("startAttempt");
      expect(startsOf(run).map((command) => command.attempt)).toEqual([
        {
          number: 2,
          kind,
          fromVisitId: visitId,
          startedByUserId: userId,
          startedAt: expect.any(String) as string,
        },
      ]);
      expect(run.state.run.attemptNumber).toBe(2);
    }
  });

  test("an overrule on match all starts one", () => {
    const { run, visitId } = finishedTriage();
    run.overrule(visitId, [route(0), route(1), route(2)]);
    expect(run.last.commands[0]?.type).toBe("startAttempt");
    expect(startsOf(run)).toMatchObject([
      { attempt: { number: 2, kind: "overrule", fromVisitId: visitId } },
    ]);
  });

  test("an overrule is recorded at the attempt's start time", () => {
    const { run, visitId } = failedReproduction();
    run.overrule(visitId, [OTHERWISE]);
    expect(firstVisit(run, "report-reproduction").routing).toMatchObject({
      overrules: [{ at: startsOf(run)[0]?.attempt.startedAt }],
    });
  });

  test("no other event starts one", () => {
    const run = new RunSimulator(bugPipeline(), bugSteps);
    const seen = new Set<string>();
    const send = run.send.bind(run);
    run.send = (event) => {
      const result = send(event);
      seen.add(event.type);
      expect(startsOf(run)).toEqual([]);
      return result;
    };
    run.start();
    run.succeed("evaluate", vague);
    run.answer(run.openQuestion("ask-for-details").id, "Chrome");
    run.succeed("evaluate", evaluation);
    run.succeed("reproduce-from-logs", confident);
    run.succeed("failing-test", { testPath: "a.test.ts" });
    run.yield("propose-fix", "Is this ok?");
    run.reply("propose-fix");
    run.succeed("propose-fix", { requiresHumanApproval: true, summary: "p" });
    run.decide("approve-fix", "approve");
    run.succeed("fix", {
      testsPass: false,
      attempts: 1,
      changedFiles: [],
      finishedAt: "2026-10-24T00:00:00Z",
    });
    expect(run.visits("fix")).toHaveLength(2);
    run.send({
      type: "task_cancelled",
      ...run.taskIds(run.latestTaskId(run.open("fix").id)),
    });
    cancel(run);
    expect(run.state.run.attemptNumber).toBe(1);

    const failing = new RunSimulator(bugPipeline(), bugSteps).start();
    failing.fail("evaluate");
    expect(startsOf(failing)).toEqual([]);
    const dropped = new RunSimulator(bugPipeline(), bugSteps).start();
    dropped.send({
      type: "task_dropped",
      visitId: dropped.open("evaluate").id,
      error: { name: "Scarn.ConcurrencyGroupFull", message: "full" },
    });
    expect(startsOf(dropped)).toEqual([]);
    expect([...seen].sort()).toEqual([
      "cancel",
      "decision_made",
      "question_answered",
      "start",
      "task_cancelled",
      "task_resumed",
      "task_succeeded",
      "task_waiting",
    ]);
  });
});

describe("decide: only a settled run starts an attempt", () => {
  function expectRefused(run: RunSimulator, act: () => unknown) {
    const before = structuredClone(run.state);
    const error = refusal(act);
    expect(error.code).toBe("not_settled");
    expect(error.message).toContain(run.state.run.status);
    expect(run.state).toEqual(before);
  }

  test.each(["active", "waiting"] as const)(
    "every action is refused on a run that is %s",
    (status) => {
      const run = new RunSimulator(reproductionPipeline(), reproductionSteps);
      run.start();
      run.succeed("evaluate", evaluation);
      run.succeed("reproduce-from-logs", confident);
      run.succeed("report-reproduction", { summary: "s", notes: "n" });
      if (status === "waiting") {
        run.yield("failing-test", "Which browser?");
      }
      expect(run.state.run.status).toBe(status);
      const { id } = firstVisit(run, "report-reproduction");
      expectRefused(run, () => run.rerun(id));
      expectRefused(run, () => run.rerun(id, "again"));
      expectRefused(run, () => run.overrule(id, [OTHERWISE]));
    },
  );

  test.each(["active", "waiting"] as const)(
    "an overrule on match all is refused on a run that is %s",
    (status) => {
      const { run, visitId } = classifiedRun();
      if (status === "waiting") {
        for (const visit of run.state.visits.filter(
          (entry) => entry.status === "active",
        )) {
          run.yieldTask(run.latestTaskId(visit.id), "Which one?");
        }
      }
      expect(run.state.run.status).toBe(status);
      expectRefused(run, () =>
        run.overrule(visitId, [route(0), route(1), route(2)]),
      );
    },
  );

  test("an action's own checks are reported first", () => {
    const { run, visitId } = classifiedRun();
    expect(refusal(() => run.rerun("nope")).code).toBe("unknown_visit");
    expect(refusal(() => run.overrule(visitId, [route(0)])).code).toBe(
      "route_set_invalid",
    );
  });
});

describe("decide: visits across attempts", () => {
  test("carried visits keep their id across three attempts", () => {
    const { run } = failedReproduction();
    const evaluate = firstVisit(run, "evaluate");
    const reproduce = firstVisit(run, "reproduce-from-logs");
    const report = firstVisit(run, "report-reproduction");
    const failingTest = firstVisit(run, "failing-test");
    run.overrule(report.id, [OTHERWISE]);
    const rejected = firstVisit(run, "not-reproduced");
    run.rerun(reproduce.id);
    const again = run.open("reproduce-from-logs");

    expect(shownIn(run, 1).map((visit) => visit.id)).toEqual([
      evaluate.id,
      reproduce.id,
      report.id,
      failingTest.id,
    ]);
    expect(shownIn(run, 2).map((visit) => visit.id)).toEqual([
      evaluate.id,
      reproduce.id,
      report.id,
      rejected.id,
    ]);
    expect(shownIn(run, 3).map((visit) => visit.id)).toEqual([
      evaluate.id,
      again.id,
    ]);
    expect(run.state.visits.map((visit) => visit.attemptNumber)).toEqual([
      1, 1, 1, 1, 2, 3,
    ]);
    expect(
      run.state.visits.map((visit) => [
        visit.supersededInAttempt,
        visit.statusBeforeSuperseded,
      ]),
    ).toEqual([
      [null, null],
      [3, "succeeded"],
      [3, "succeeded"],
      [2, "failed"],
      [3, "failed"],
      [null, null],
    ]);
  });

  test("an overrule on match all carries the other lanes", () => {
    const { run, visitId } = finishedTriage();
    run.overrule(visitId, [route(0), route(1), route(2)]);
    const removed = firstVisit(run, "link-duplicates");
    expect(removed).toMatchObject({
      attemptNumber: 1,
      supersededInAttempt: 2,
      statusBeforeSuperseded: "succeeded",
    });
    expect(shownIn(run, 2)).toEqual(
      shownIn(run, 1).filter((visit) => visit.id !== removed.id),
    );
  });

  test("a visit cancelled with its run is kept as cancelled", () => {
    const { run } = atSummarise();
    cancel(run);
    run.rerun(firstVisit(run, "summarise").id);
    expect(firstVisit(run, "summarise")).toMatchObject({
      status: "superseded",
      statusBeforeSuperseded: "cancelled",
    });
  });
});

describe("decide: the overrule preview", () => {
  test("reads the commands of an overrule that starts an attempt", () => {
    const { run, visitId } = finishedTriage();
    const before = structuredClone(run.state);
    const { commands } = run.overrule(visitId, [route(0), route(2), route(3)]);
    expect(
      summarizeOverrule(run.document, before, visitId, commands),
    ).toMatchObject({
      reopensRun: true,
      cancelledTasks: 0,
      lanesRemoved: [{ route: route(1) }],
      mergesRerun: ["write-failing-test", "summarise"],
      started: ["write-failing-test"],
    });
  });
});
