import { describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type NodeVisitContract,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import type { Next } from "@scarn/shared-core/pipelines";
import {
  RUN_NOT_FINISHED_REASON,
  RUN_NOT_SETTLED_REASON,
  canOverruleVisit,
  canRerunVisit,
  resolveStepMessageGate,
  unsettledRunReason,
  type StepMessageGate,
} from "./execution-step-action-guards";
import {
  buildLane,
  buildRunExecution,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

const EXECUTION_ID = "019e9a92-b432-73e8-9341-3519156fa696";
const VISIT_ID = "019e9a92-b432-73e8-9341-3519156fa698";
const TASK_ID = "019e9a92-b432-73e8-9341-3519156fa699";
const OUTER_LANE_ID = "019e9a92-b432-73e8-9341-3519156fa720";
const OUTER_GROUP_ID = "019e9a92-b432-73e8-9341-3519156fa721";
const INNER_LANE_ID = "019e9a92-b432-73e8-9341-3519156fa722";
const INNER_GROUP_ID = "019e9a92-b432-73e8-9341-3519156fa723";

type RunStatus = PipelineExecutionContract["runStatus"];
type LaneStatus = PipelineExecutionContract["lanes"][number]["status"];
type GroupStatus = PipelineExecutionContract["laneGroups"][number]["status"];

const next: Next = {
  routes: [
    { when: { path: "result.ok", op: "equal", value: true }, to: "ship" },
  ],
  otherwise: { to: "fix" },
  overridable: true,
};

const visitIn = (
  laneId: string | null,
  overrides: Partial<Omit<NodeVisitContract, "id" | "nodeId">> = {},
) =>
  buildVisit({
    id: VISIT_ID,
    nodeId: "fix",
    laneId: laneId === null ? null : parseUuidV7(laneId),
    tasks: [buildVisitTask({ taskId: TASK_ID })],
    routing: {
      checked: [],
      taken: [{ kind: "route", index: 0 }],
      overrules: [],
    },
    ...overrides,
  });

const group = (
  id: string,
  parentLaneId: string | null,
  status: GroupStatus,
): PipelineExecutionContract["laneGroups"][number] => ({
  id: parseUuidV7(id),
  parentLaneId: parentLaneId === null ? null : parseUuidV7(parentLaneId),
  spawnedByVisitId: parseUuidV7(VISIT_ID),
  kind: "each",
  laneCount: 1,
  maxConcurrency: null,
  toleratedFailures: { count: 0 },
  status,
});

/** A run with one lane nested in another. */
const runWith = (
  runStatus: RunStatus,
  {
    outer = "active",
    inner = "active",
    innerGroup = "open",
  }: { outer?: LaneStatus; inner?: LaneStatus; innerGroup?: GroupStatus } = {},
) =>
  buildRunExecution({
    id: EXECUTION_ID,
    runStatus,
    laneGroups: [
      group(OUTER_GROUP_ID, null, "open"),
      group(INNER_GROUP_ID, OUTER_LANE_ID, innerGroup),
    ],
    lanes: [
      buildLane({
        id: OUTER_LANE_ID,
        laneGroupId: OUTER_GROUP_ID,
        status: outer,
      }),
      buildLane({
        id: INNER_LANE_ID,
        laneGroupId: INNER_GROUP_ID,
        status: inner,
      }),
    ],
  });

const steeringGate = (
  execution: PipelineExecutionContract,
  visit: NodeVisitContract,
  isMutating = false,
) =>
  resolveStepMessageGate({
    canWriteExecutions: true,
    execution,
    visit,
    nodeKind: "step",
    taskKind: "agent",
    currentVisitHref: null,
    isMutating,
  });

const waitsForRun: StepMessageGate = {
  kind: "disabled",
  reason: RUN_NOT_SETTLED_REASON,
};
const cannotRerun: StepMessageGate = {
  kind: "disabled",
  reason: "This visit can't be rerun",
};

describe("a run that hasn't settled", () => {
  test.each(["active", "waiting"] as const)(
    "refuses rerun, overrule and steering while %s",
    (runStatus) => {
      const run = runWith(runStatus);
      expect(canRerunVisit(run, visitIn(null))).toBe(false);
      expect(canOverruleVisit(run, visitIn(null), next)).toBe(false);
      expect(steeringGate(run, visitIn(null))).toEqual(waitsForRun);
      expect(steeringGate(run, visitIn(null), true)).toEqual(waitsForRun);
    },
  );

  test("keeps steering hidden on a visit still running, and on a cancelled one", () => {
    const run = runWith("active");
    const running = visitIn(null, {
      status: "active",
      tasks: [buildVisitTask({ taskId: TASK_ID, status: "running" })],
    });
    expect(steeringGate(run, running)).toEqual({ kind: "hidden" });
    expect(steeringGate(run, visitIn(null, { status: "cancelled" }))).toEqual({
      kind: "hidden",
    });
  });

  test("keeps the other reason when the visit couldn't be rerun anyway", () => {
    expect(
      steeringGate(
        runWith("active", { inner: "cancelled" }),
        visitIn(INNER_LANE_ID),
      ),
    ).toEqual(cannotRerun);
  });
});

describe("a settled run", () => {
  test.each(["succeeded", "failed"] as const)(
    "allows all three when %s, in a lane or not",
    (runStatus) => {
      const run = runWith(runStatus);
      for (const visit of [visitIn(null), visitIn(INNER_LANE_ID)]) {
        expect(canRerunVisit(run, visit)).toBe(true);
        expect(canOverruleVisit(run, visit, next)).toBe(true);
        expect(steeringGate(run, visit)).toEqual({ kind: "ready" });
      }
    },
  );

  test("when cancelled, allows rerun and steering outside a lane only, and never overrule", () => {
    const run = runWith("cancelled");
    expect(canRerunVisit(run, visitIn(null))).toBe(true);
    expect(steeringGate(run, visitIn(null))).toEqual({ kind: "ready" });
    expect(canRerunVisit(run, visitIn(INNER_LANE_ID))).toBe(false);
    expect(steeringGate(run, visitIn(INNER_LANE_ID))).toEqual(cannotRerun);
    expect(canOverruleVisit(run, visitIn(null), next)).toBe(false);
    expect(canOverruleVisit(run, visitIn(INNER_LANE_ID), next)).toBe(false);
  });

  test.each([
    ["a cancelled lane", { inner: "cancelled" }],
    ["a lane nested in a cancelled one", { outer: "cancelled" }],
    ["a failed lane group", { innerGroup: "failed" }],
  ] as const)("refuses a visit in %s", (_name, lanes) => {
    const run = runWith("succeeded", lanes);
    const visit = visitIn(INNER_LANE_ID);
    expect(canRerunVisit(run, visit)).toBe(false);
    expect(canOverruleVisit(run, visit, next)).toBe(false);
    expect(steeringGate(run, visit)).toEqual(cannotRerun);
  });
});

describe("unsettledRunReason", () => {
  const rerunReason = (
    run: PipelineExecutionContract,
    visit: NodeVisitContract | null,
  ) => unsettledRunReason(run, (settled) => canRerunVisit(settled, visit));

  test("suggests cancelling the run where that allows the action", () => {
    expect(rerunReason(runWith("active"), visitIn(null))).toBe(
      RUN_NOT_SETTLED_REASON,
    );
    expect(steeringGate(runWith("waiting"), visitIn(null))).toEqual(
      waitsForRun,
    );
  });

  test("only says to wait where a cancelled run would refuse the action", () => {
    const inLane = visitIn(INNER_LANE_ID);
    expect(rerunReason(runWith("waiting"), inLane)).toBe(
      RUN_NOT_FINISHED_REASON,
    );
    expect(steeringGate(runWith("active"), inLane)).toEqual({
      kind: "disabled",
      reason: RUN_NOT_FINISHED_REASON,
    });
    for (const visit of [visitIn(null), inLane]) {
      expect(
        unsettledRunReason(runWith("active"), (settled) =>
          canOverruleVisit(settled, visit, next),
        ),
      ).toBe(RUN_NOT_FINISHED_REASON);
    }
  });

  test("is null when something else rules the action out", () => {
    const run = runWith("active", { outer: "cancelled" });
    expect(rerunReason(run, null)).toBeNull();
    expect(
      rerunReason(run, visitIn(null, { status: "superseded" })),
    ).toBeNull();
    expect(rerunReason(run, visitIn(INNER_LANE_ID))).toBeNull();
    expect(
      unsettledRunReason(run, (settled) =>
        canOverruleVisit(settled, visitIn(null), undefined),
      ),
    ).toBeNull();
  });

  test.each(["succeeded", "failed", "cancelled"] as const)(
    "is null once the run is %s",
    (runStatus) => {
      expect(rerunReason(runWith(runStatus), visitIn(null))).toBeNull();
      expect(
        rerunReason(runWith(runStatus), visitIn(INNER_LANE_ID)),
      ).toBeNull();
    },
  );
});
