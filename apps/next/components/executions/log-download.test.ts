import { describe, expect, test } from "bun:test";
import type { LogLineContract } from "@scarn/api/frontend-contracts";
import { formatLogFile, logFileName } from "./log-download";

const lines: LogLineContract[] = [
  {
    seq: 1,
    stream: "worker",
    ts: "2026-01-01T00:00:00.000Z",
    content: "starting",
    level: "info",
  },
  {
    seq: 2,
    stream: "ai-server",
    ts: "2026-01-01T00:00:01.000Z",
    content: "boom",
    level: "error",
  },
];

describe("logFileName", () => {
  test("slugifies the step name", () => {
    expect(logFileName("Plan the fix!", 2)).toBe("plan-the-fix-run2.log");
    expect(logFileName("Café · Review", 1)).toBe("cafe-review-run1.log");
    expect(logFileName("***", 3)).toBe("step-run3.log");
  });
});

describe("formatLogFile", () => {
  test("writes timestamp, stream, level and text per line under a header", () => {
    expect(
      formatLogFile({ stepName: "Implement", runNumber: 2, lines, complete: true }),
    ).toBe(
      [
        "# Implement, run 2: 2 lines",
        "2026-01-01T00:00:00.000Z\tworker\tinfo\tstarting",
        "2026-01-01T00:00:01.000Z\tai-server\terror\tboom",
        "",
      ].join("\n"),
    );
  });

  test("says in the first line when the run is still going", () => {
    const text = formatLogFile({
      stepName: "Implement",
      runNumber: 1,
      lines,
      complete: false,
      now: new Date("2026-01-01T00:00:05.000Z"),
    });
    expect(text.split("\n")[0]).toBe(
      "# Implement, run 1: still running, 2 lines received by 2026-01-01T00:00:05.000Z",
    );
  });
});
