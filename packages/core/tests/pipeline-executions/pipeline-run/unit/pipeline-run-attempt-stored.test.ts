import { describe, expect, test } from "bun:test";
import {
  CURRENT_RUN_ATTEMPT_SCHEMA_VERSION,
  readStoredRunAttempt,
} from "@/pipeline-executions/pipeline-run/contracts/pipeline-run-attempt-stored";
import { readRunAttemptRow } from "@/pipeline-executions/pipeline-run/infra/pipeline-run-attempt-rows";
import v1RunAttempt from "../fixtures/v1-run-attempt.json";

const startedAt = new Date("2026-10-24T00:00:00.000Z");
const completedAt = new Date("2026-10-24T01:00:00.000Z");

const row = {
  ...v1RunAttempt,
  pipelineRunId: "019a0000-0000-7000-8000-000000000010",
  number: 2,
  kind: "rerun" as const,
  fromVisitId: "019a0000-0000-7000-8000-000000000004",
  startedByUserId: "019a0000-0000-7000-8000-000000000020",
  startedAt,
  status: "failed" as const,
  endNodeId: "end",
  cancelledByUserId: null,
  completedAt,
};

const emptyColumns = { errorJson: null, outputJson: null, lanesJson: null };

describe("run attempt stored reader", () => {
  test("the fixture is at the current version", () => {
    expect(v1RunAttempt.schemaVersion).toBe(CURRENT_RUN_ATTEMPT_SCHEMA_VERSION);
  });

  test("reads a v1 attempt", () => {
    expect(readStoredRunAttempt(1, v1RunAttempt) as unknown).toEqual({
      success: true,
      value: {
        error: v1RunAttempt.errorJson,
        output: v1RunAttempt.outputJson,
        lanes: v1RunAttempt.lanesJson,
      },
    });
  });

  test("reads a v1 attempt through the row mapper", () => {
    expect(readRunAttemptRow(row) as unknown).toEqual({
      success: true,
      value: {
        number: 2,
        kind: "rerun",
        fromVisitId: row.fromVisitId,
        startedByUserId: row.startedByUserId,
        startedAt: startedAt.toISOString(),
        snapshot: {
          status: "failed",
          endNodeId: "end",
          cancelledByUserId: null,
          completedAt: completedAt.toISOString(),
          error: v1RunAttempt.errorJson,
          output: v1RunAttempt.outputJson,
          lanes: v1RunAttempt.lanesJson,
        },
      },
    });
  });

  test("reads the latest attempt, which has no snapshot", () => {
    const read = readRunAttemptRow({ ...row, ...emptyColumns, status: null });
    expect(read.success && read.value.snapshot).toBeNull();
    expect(read.success).toBe(true);
  });

  test("a snapshot without lanes is unreadable", () => {
    expect(readRunAttemptRow({ ...row, lanesJson: null })).toEqual({
      success: false,
      reason: "a snapshot has no lanes_json",
    });
  });

  test("reads statuses and a transition kind it doesn't know", () => {
    const lanesJson = {
      laneGroups: { group: { status: "retired", laneCount: 1 } },
      lanes: {
        lane: {
          status: "retired",
          arrivedAtNodeId: "merge",
          arrivalArgs: {},
          arrivedFromVisitId: null,
          arrivalTransition: { kind: "retired", index: 0 },
          mergedIntoVisitId: null,
        },
      },
    };
    const read = readStoredRunAttempt(1, { ...emptyColumns, lanesJson });
    expect(read.success && (read.value.lanes as unknown)).toEqual(lanesJson);
  });

  test("a structurally broken column is unreadable", () => {
    const broken = [
      { errorJson: { name: "NoMessage" } },
      { outputJson: ["not", "an", "object"] },
      { lanesJson: { laneGroups: {} } },
      { lanesJson: { laneGroups: {}, lanes: { lane: { status: "ended" } } } },
    ];
    for (const columns of broken) {
      const read = readStoredRunAttempt(1, { ...emptyColumns, ...columns });
      expect(read.success).toBe(false);
      expect(!read.success && read.reason).toBeTruthy();
    }
  });

  test("an unknown schema_version is unreadable", () => {
    expect(readStoredRunAttempt(99, v1RunAttempt)).toEqual({
      success: false,
      reason: "unknown schema_version 99 (current is 1)",
    });
  });
});
