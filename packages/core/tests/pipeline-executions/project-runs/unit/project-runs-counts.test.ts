import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  decodeProjectRunsCursor,
  encodeProjectRunsCursor,
} from "@scarn/core/pipeline-executions/project-runs/application/list-project-runs";
import { projectRunsCounts } from "@scarn/core/pipeline-executions/project-runs/application/project-runs-counts";
import type { ProjectRunCountGroup } from "@scarn/core/pipeline-executions/project-runs/application/project-runs-reader";

const pipelineId = createUuidV7();
const automation = { id: createUuidV7(), key: "nightly", title: null };

const group = (
  overrides: Partial<ProjectRunCountGroup>,
): ProjectRunCountGroup => ({
  status: "running",
  type: "pipeline",
  whatRanFilter: pipelineId,
  whatRanName: "Review",
  startedByAutomation: null,
  startedByActor: false,
  startedByUserId: null,
  startedByUsername: null,
  outcome: null,
  scheduled: false,
  atNode: true,
  count: 1,
  ...overrides,
});

const groups = [
  group({ status: "needs-you", count: 2, startedByActor: true }),
  group({ status: "done", count: 3, startedByAutomation: automation }),
  group({
    status: "queued",
    type: "task",
    whatRanFilter: "task",
    whatRanName: "Task",
    count: 4,
    atNode: false,
  }),
];

describe("projectRunsCounts", () => {
  test("rolls groups up into buckets and facets", () => {
    const counts = projectRunsCounts(groups, {}, true);
    expect(counts.buckets).toEqual({
      "needs-you": 2,
      "in-progress": 4,
      finished: 3,
    });
    expect(counts.total).toBe(9);
    expect(counts.overall).toEqual({ inProgress: 4, needsYou: true });
    expect(counts.startedBy).toEqual([
      { filter: "me", label: "You", inProgress: 0, needsYou: true, count: 2 },
      {
        filter: automation.id,
        label: "nightly",
        inProgress: 0,
        needsYou: false,
        count: 3,
      },
    ]);
    expect(counts.whatRan.map((entry) => entry.whatRan.kind)).toEqual([
      "pipeline",
      "task",
    ]);
  });

  test("atNode narrows the buckets and the startedBy facet", () => {
    const counts = projectRunsCounts(
      groups,
      { whatRan: { in: [pipelineId] }, atNode: ["build"] },
      false,
    );
    expect(counts.total).toBe(5);
    expect(counts.startedBy).toEqual([
      {
        filter: automation.id,
        label: "nightly",
        inProgress: 0,
        needsYou: false,
        count: 3,
      },
    ]);
    expect(counts.whatRan).toHaveLength(2);
  });

  test("startedBy narrows the whatRan facet, not its own", () => {
    const counts = projectRunsCounts(
      groups,
      { startedBy: { in: ["me"] } },
      true,
    );
    expect(counts.total).toBe(2);
    expect(counts.whatRan).toEqual([
      {
        filter: pipelineId,
        whatRan: { kind: "pipeline", id: pipelineId, name: "Review" },
        inProgress: 0,
        needsYou: true,
        count: 2,
      },
    ]);
    expect(counts.startedBy).toHaveLength(2);
  });

  test("scheduled Tasks get a Scheduled facet and filter", () => {
    const scheduledGroups = [
      ...groups,
      group({
        status: "running",
        type: "task",
        whatRanFilter: "task",
        whatRanName: "Task",
        startedByAutomation: automation,
        scheduled: true,
        atNode: false,
        count: 5,
      }),
    ];
    expect(
      projectRunsCounts(scheduledGroups, {}, true).startedBy.map(
        (entry) => [entry.filter, entry.inProgress] as const,
      ),
    ).toEqual([
      ["me", 0],
      ["scheduled", 5],
      [automation.id, 5],
    ]);
    const filtered = projectRunsCounts(
      scheduledGroups,
      { startedBy: { in: ["scheduled"] } },
      true,
    );
    expect(filtered.total).toBe(5);
    expect(projectRunsCounts(groups, {}, true).startedBy).toHaveLength(2);
  });

  test("excluded values drop out of the other facets", () => {
    const counts = projectRunsCounts(
      groups,
      { whatRan: { notIn: ["task"] } },
      true,
    );
    expect(counts.total).toBe(5);
    expect(counts.whatRan).toHaveLength(2);
  });
});

describe("projectRunsCounts per facet value", () => {
  const userId = createUuidV7();
  const facetGroups = [
    ...groups,
    group({
      status: "failed",
      type: "step",
      whatRanFilter: createUuidV7(),
      whatRanName: "Triage",
      startedByUserId: userId,
      startedByUsername: "ada",
      outcome: "TIMEOUT",
      atNode: false,
      count: 6,
    }),
  ];

  test("lists kinds, outcomes and starters with their labels", () => {
    const counts = projectRunsCounts(facetGroups, {}, true);
    expect(counts.kinds).toEqual([
      { label: "pipeline", count: 5, inProgress: 0, needsYou: true },
      { label: "step", count: 6, inProgress: 0, needsYou: false },
      { label: "task", count: 4, inProgress: 4, needsYou: false },
    ]);
    expect(counts.outcomes).toEqual([
      { label: "TIMEOUT", count: 6, inProgress: 0, needsYou: false },
    ]);
    expect(counts.startedByUsers).toEqual([
      { userId, label: "ada", count: 6, inProgress: 0, needsYou: false },
    ]);
    expect(counts.statuses.failed).toBe(6);
  });

  test("buckets ignore the status filter; the total doesn't", () => {
    const counts = projectRunsCounts(
      facetGroups,
      { statuses: ["done"], kinds: { in: ["pipeline", "step"] } },
      true,
    );
    expect(counts.buckets).toEqual({
      "needs-you": 2,
      "in-progress": 0,
      finished: 9,
    });
    expect(counts.total).toBe(3);
  });

  test("a facet's counts ignore its own filter but not the others", () => {
    const counts = projectRunsCounts(
      facetGroups,
      { statuses: ["done", "failed"], kinds: { in: ["step"] } },
      true,
    );
    expect(counts.kinds.map((entry) => [entry.label, entry.count])).toEqual([
      ["pipeline", 3],
      ["step", 6],
      ["task", 0],
    ]);
    expect(counts.whatRan.map((entry) => entry.count)).toEqual([6]);
    expect(counts.outcomes.map((entry) => entry.count)).toEqual([6]);
  });

  test("an unresolved username falls back to the id", () => {
    const counts = projectRunsCounts(
      [group({ startedByUserId: userId, startedByUsername: null })],
      {},
      false,
    );
    expect(counts.startedByUsers[0]?.label).toBe(userId);
  });
});

describe("project runs cursor", () => {
  test("round-trips", () => {
    const cursor = {
      sort: "created-asc" as const,
      key: "2026-05-01T10:00:00.123456Z",
      id: createUuidV7(),
    };
    expect(
      decodeProjectRunsCursor(encodeProjectRunsCursor(cursor), "created-asc"),
    ).toEqual(cursor);
  });

  test("rejects a cursor from another sort", () => {
    const cursor = encodeProjectRunsCursor({
      sort: "updated-desc",
      key: "2026-05-01T10:00:00.123456Z",
      id: createUuidV7(),
    });
    expect(() => decodeProjectRunsCursor(cursor, "created-desc")).toThrow(
      expect.objectContaining({ code: "INVALID_PROJECT_RUNS_CURSOR" }),
    );
  });

  test("rejects garbage", () => {
    expect(() => decodeProjectRunsCursor("garbage", "updated-desc")).toThrow();
    expect(() =>
      decodeProjectRunsCursor(
        Buffer.from("updated-desc|2026-05-01T10:00:00Z|nope").toString(
          "base64url",
        ),
        "updated-desc",
      ),
    ).toThrow();
    expect(() =>
      decodeProjectRunsCursor(
        Buffer.from(`2026-05-01T10:00:00Z|${createUuidV7()}`).toString(
          "base64url",
        ),
        "updated-desc",
      ),
    ).toThrow();
  });
});
