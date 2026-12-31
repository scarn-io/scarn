import { describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { buildRun } from "@/components/runs/runs-list-fixtures";
import {
  buildRunAttempt,
  buildRunExecution,
  buildRunVersion,
  buildVisit,
} from "./execution-detail-view.test-helpers";
import { formatClockTime, formatShortDate } from "./format-datetime";
import {
  attemptOptions,
  attemptRunRow,
  attemptStartedText,
  attemptStarterName,
} from "./run-attempt-options";

const id = (suffix: string) =>
  parseUuidV7(`019e9a92-b432-73e8-9341-${suffix.padStart(12, "0")}`);
const VIEWER = id("1");
const BOB = id("2");
const STRANGER = id("3");
const members = [{ userId: BOB, username: "bob" }];

const run = buildRunExecution({
  id: id("e1"),
  attemptNumber: 3,
  status: "waiting",
  runStatus: "waiting",
  startedBy: { kind: "automation", key: "nightly", title: "Nightly" } as never,
  attempts: [
    buildRunAttempt({ number: 1, status: "failed", endNodeId: "stop" }),
    buildRunAttempt({ number: 2, status: "failed", startedByUserId: BOB }),
    buildRunAttempt({
      number: 3,
      status: "waiting",
      startedByUserId: VIEWER,
    }),
  ],
});

describe("attemptOptions", () => {
  test("lists the attempts newest first with their outcomes", () => {
    expect(
      attemptOptions(run, buildRun({ status: "needs-you" })).map(
        ({ number, status }) => [number, status],
      ),
    ).toEqual([
      [3, "needs-you"],
      [2, "failed"],
      [1, "ended"],
    ]);
  });

  test("the latest falls back to the run's own status without its row", () => {
    expect(attemptOptions(run, null)[0]?.status).toBe("waiting");
  });

  test("a settled run's own status wins over a row read at another moment", () => {
    const settled = { ...run, status: "succeeded" as const };
    const row = buildRun({ status: "running" });
    expect(attemptOptions(settled, row)[0]?.status).toBe("done");
    expect(
      attemptOptions(settled, {
        status: "ended",
        updatedAt: settled.updatedAt,
      })[0]?.status,
    ).toBe("ended");
  });

  test("a run that lists no attempts has its one", () => {
    const options = attemptOptions(
      { ...run, attemptNumber: 1, attempts: [] },
      null,
    );
    expect(options).toHaveLength(1);
    expect(options[0]).toMatchObject({ number: 1, startedByUserId: null });
  });
});

describe("attemptStarterName", () => {
  const [third, second, first] = attemptOptions(run, null);
  const name = (option: typeof first) =>
    option &&
    attemptStarterName(option, {
      startedBy: run.startedBy,
      viewerUserId: VIEWER,
      members,
    });

  test("names the viewer, a member, and what started the run", () => {
    expect(name(third)).toBe("you");
    expect(name(second)).toBe("bob");
    expect(name(first)).toBe("Nightly");
  });

  test("someone who is no longer a member is someone", () => {
    expect(name(second && { ...second, startedByUserId: STRANGER })).toBe(
      "someone",
    );
  });
});

describe("attemptStartedText", () => {
  const startedAt = "2026-06-05T12:00:00.000Z";

  test("is a time today and carries the date on another day", () => {
    const time = formatClockTime(startedAt) ?? "";
    expect(attemptStartedText(startedAt, new Date(startedAt))).toBe(time);
    expect(
      attemptStartedText(startedAt, new Date("2026-06-08T12:00:00.000Z")),
    ).toBe(`${formatShortDate(startedAt) ?? ""}, ${time}`);
  });
});

describe("attemptRunRow", () => {
  const row = buildRun({ status: "done", outcome: null });

  test("shows a crashed attempt's status, error and end time", () => {
    const shown = buildRunExecution({
      id: id("e1"),
      status: "failed",
      runStatus: "failed",
      updatedAt: "2026-06-05T12:00:40.000Z",
      visits: [
        buildVisit({
          id: id("4"),
          nodeId: "review",
          status: "failed",
          error: { name: "ReviewCrashed", message: "boom" },
        }),
      ],
    });
    expect(attemptRunRow(row, shown, null)).toMatchObject({
      title: row.title,
      status: "failed",
      outcome: "ReviewCrashed",
      updatedAt: "2026-06-05T12:00:40.000Z",
    });
  });

  test("an attempt that ended at a fail node reads its error label", () => {
    const version = buildRunVersion();
    const shown = buildRunExecution({
      id: id("e1"),
      status: "failed",
      runStatus: "failed",
      endNodeId: "stop",
    });
    const withStop = {
      ...version,
      definition: {
        ...version.definition,
        nodes: { stop: { kind: "fail", error: "Rejected" } },
      },
    };
    expect(attemptRunRow(row, shown, withStop)).toMatchObject({
      status: "ended",
      outcome: "Rejected",
    });
  });
});
