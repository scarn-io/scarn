import { describe, expect, test } from "bun:test";
import type {
  ConversationMessageContract,
  NodeVisitContract,
  TaskMessageContract,
} from "@scarn/api/frontend-contracts";
import { AGENT_MESSAGE_CUT_SUFFIX } from "@scarn/core/conversations/conversation/domain/agent-message-body";
import {
  buildStepTimeline,
  timelineRunCause,
  type StepTimelineItem,
} from "./step-timeline";
import type { StepThreadRun } from "./step-thread-model";

const at = (minute: number) =>
  `2026-01-01T12:${String(minute).padStart(2, "0")}:00.000Z`;

const run = (
  taskRunId: string,
  minute: number,
  overrides: Partial<StepThreadRun> = {},
): StepThreadRun =>
  ({
    taskRunId,
    previousTaskRunId: null,
    status: "succeeded",
    createdAt: at(minute),
    messages: [],
    sessionRestored: null,
    runNumber: 1,
    visitId: "visit-1",
    attemptNumber: 1,
    startedAt: at(minute),
    completedAt: at(minute + 1),
    workBranch: null,
    ...overrides,
  }) as unknown as StepThreadRun;

const steering = (id: string, body: string) =>
  ({ id, body, quoteText: null }) as unknown as TaskMessageContract;

const message = (
  id: string,
  minute: number,
  authorKind: ConversationMessageContract["authorKind"],
  taskRunId: string | null,
): ConversationMessageContract =>
  ({
    id,
    authorKind,
    authorName: authorKind === "person" ? "ada" : null,
    taskRunId,
    body: id,
    createdAt: at(minute),
  }) as ConversationMessageContract;

const visit = (
  id: string,
  resultTaskId: string | null,
  result: NodeVisitContract["result"] = null,
) =>
  ({ id, resultTaskId, result }) as unknown as Pick<
    NodeVisitContract,
    "id" | "resultTaskId" | "result"
  >;

const shape = (items: StepTimelineItem[]) =>
  items.map((item) => {
    switch (item.type) {
      case "runStart":
        return `runStart:${item.run.taskRunId}:${item.cause}`;
      case "steer":
        return `steer:${item.message.id}`;
      case "work":
        return `work:${item.run.taskRunId}:${item.folded ? "folded" : "open"}`;
      case "message":
        return `message:${item.message.id}`;
      case "findings":
        return `findings:${item.run.taskRunId}:${item.latest ? "latest" : "earlier"}`;
    }
  });

describe("buildStepTimeline", () => {
  test("one run: a divider, its open work and its findings", () => {
    const items = buildStepTimeline({
      runs: [run("t1", 0)],
      messages: [],
      visits: [visit("visit-1", "t1", { verdict: "ok" })],
    });
    expect(shape(items)).toEqual([
      "runStart:t1:Started by pipeline",
      "work:t1:open",
      "findings:t1:latest",
    ]);
  });

  test("a steered retry across two visits: each run ends with its visit's findings", () => {
    const items = buildStepTimeline({
      runs: [
        run("t1", 0),
        run("t2", 5, {
          runNumber: 2,
          visitId: "visit-2",
          messages: [steering("s1", "Look at the tests too")],
        }),
      ],
      messages: [],
      visits: [
        visit("visit-1", "t1", { verdict: "ok" }),
        visit("visit-2", "t2", { verdict: "better" }),
      ],
    });
    expect(shape(items)).toEqual([
      "runStart:t1:Started by pipeline",
      "work:t1:folded",
      "findings:t1:earlier",
      "runStart:t2:Retried with steering",
      "steer:s1",
      "work:t2:open",
      "findings:t2:latest",
    ]);
    const findings = items.filter((item) => item.type === "findings");
    expect(findings.map((item) => item.visitId)).toEqual([
      "visit-1",
      "visit-2",
    ]);
  });

  test("a hand-over: replies follow the run they answer, continuations follow them", () => {
    const items = buildStepTimeline({
      runs: [
        run("t1", 0, { status: "yielded" }),
        run("t2", 10, { runNumber: 2, status: "yielded" }),
        run("t3", 20, { runNumber: 3 }),
      ],
      messages: [
        message("a1", 2, "agent", "t1"),
        message("p1", 8, "person", null),
        message("a2", 12, "agent", "t2"),
        message("p2", 15, "person", null),
        message("x1", 16, "system", null),
        message("a3", 22, "agent", "t3"),
      ],
      visits: [visit("visit-1", "t3", { summary: "done" })],
    });
    expect(shape(items)).toEqual([
      "runStart:t1:Started by pipeline",
      "work:t1:folded",
      "message:a1",
      "message:p1",
      "runStart:t2:Continued after your reply",
      "work:t2:folded",
      "message:a2",
      "message:p2",
      "message:x1",
      "runStart:t3:Continued after your reply",
      "work:t3:open",
      "message:a3",
      "findings:t3:latest",
    ]);
  });

  test("a failed run with no result has no findings card", () => {
    const items = buildStepTimeline({
      runs: [
        run("t1", 0, { status: "failed" }),
        run("t2", 5, { runNumber: 2, attemptNumber: 2, status: "failed" }),
      ],
      messages: [],
      visits: [visit("visit-1", null)],
    });
    expect(shape(items)).toEqual([
      "runStart:t1:Started by pipeline",
      "work:t1:folded",
      "runStart:t2:Retry 1",
      "work:t2:open",
    ]);
  });

  test("a result from a run outside the thread shows no card", () => {
    const items = buildStepTimeline({
      runs: [run("t1", 0)],
      messages: [],
      visits: [visit("visit-1", "elsewhere", { verdict: "ok" })],
    });
    expect(items.some((item) => item.type === "findings")).toBe(false);
  });

  test("messages from a run outside the thread go after the last run", () => {
    const items = buildStepTimeline({
      runs: [run("t1", 0), run("t2", 5, { runNumber: 2 })],
      messages: [
        message("a0", 1, "agent", "unknown"),
        message("a1", 2, "agent", "t1"),
      ],
      visits: [],
    });
    expect(shape(items)).toEqual([
      "runStart:t1:Started by pipeline",
      "work:t1:folded",
      "message:a1",
      "runStart:t2:Re-run",
      "work:t2:open",
      "message:a0",
    ]);
  });

  test("with no runs every message still shows", () => {
    const items = buildStepTimeline({
      runs: [],
      messages: [message("a1", 2, "agent", "t1")],
      visits: [],
    });
    expect(shape(items)).toEqual(["message:a1"]);
  });
});

describe("buildStepTimeline with unworked agent messages", () => {
  const handOverRuns = [
    run("t1", 0, { status: "yielded" }),
    run("t2", 10, { runNumber: 2, status: "yielded" }),
  ];
  const handOverMessages = [
    message("a1", 2, "agent", "t1"),
    message("p1", 8, "person", null),
    message("a2", 12, "agent", "t2"),
    message("x1", 16, "system", null),
  ];
  const messageIds = (items: StepTimelineItem[]) =>
    items.flatMap((item) =>
      item.type === "message" ? [String(item.message.id)] : [],
    );

  test("by default every message shows, as on the step page", () => {
    const items = buildStepTimeline({
      runs: handOverRuns,
      messages: handOverMessages,
      visits: [],
      workFinalText: new Map([
        ["t1", "a1"],
        ["t2", "a2"],
      ]),
    });
    expect(messageIds(items)).toEqual(["a1", "p1", "a2", "x1"]);
  });

  test("an agent message its run's work ends with is left out; people's and system messages stay", () => {
    const items = buildStepTimeline({
      runs: handOverRuns,
      messages: handOverMessages,
      visits: [],
      agentMessages: "unworked",
      workFinalText: new Map([
        ["t1", "a1"],
        ["t2", "a2"],
      ]),
    });
    expect(shape(items)).toEqual([
      "runStart:t1:Started by pipeline",
      "work:t1:folded",
      "message:p1",
      "runStart:t2:Continued after your reply",
      "work:t2:open",
      "message:x1",
    ]);
  });

  test("a message carrying a grant request stays", () => {
    const items = buildStepTimeline({
      runs: [run("t1", 0, { status: "yielded" })],
      messages: [
        {
          ...message("a1", 2, "agent", "t1"),
          grantRequestId: "grant-1",
        } as ConversationMessageContract,
      ],
      visits: [],
      agentMessages: "unworked",
      workFinalText: new Map([["t1", "a1"]]),
    });
    expect(messageIds(items)).toEqual(["a1"]);
  });

  test("a message whose run shows no work stays", () => {
    const items = buildStepTimeline({
      runs: [run("t1", 0, { status: "yielded" })],
      messages: [message("a1", 2, "agent", "t1")],
      visits: [],
      agentMessages: "unworked",
      workFinalText: new Map([["t1", null]]),
    });
    expect(messageIds(items)).toEqual(["a1"]);
  });

  test("a message the work's final text doesn't match stays", () => {
    const items = buildStepTimeline({
      runs: [run("t1", 0, { status: "yielded" })],
      messages: [message("a1", 2, "agent", "t1")],
      visits: [],
      agentMessages: "unworked",
      workFinalText: new Map([["t1", "something else"]]),
    });
    expect(messageIds(items)).toEqual(["a1"]);
  });

  test("a message cut to 10,000 characters is left out when the work holds it in full", () => {
    const full = "x".repeat(12_000);
    const cut = {
      ...message("a1", 2, "agent", "t1"),
      body: `${"x".repeat(10_000 - AGENT_MESSAGE_CUT_SUFFIX.length)}${AGENT_MESSAGE_CUT_SUFFIX}`,
    };
    const items = buildStepTimeline({
      runs: [run("t1", 0, { status: "yielded" })],
      messages: [cut],
      visits: [],
      agentMessages: "unworked",
      workFinalText: new Map([["t1", full]]),
    });
    expect(messageIds(items)).toEqual([]);
  });

  test("until its work reports, folded work keeps its message and the latest run's open work doesn't", () => {
    const items = buildStepTimeline({
      runs: handOverRuns,
      messages: handOverMessages,
      visits: [],
      agentMessages: "unworked",
    });
    expect(messageIds(items)).toEqual(["a1", "p1", "x1"]);
  });
});

describe("timelineRunCause", () => {
  test("steering wins over a retry", () => {
    expect(
      timelineRunCause(
        { runNumber: 2, attemptNumber: 2, messages: [steering("s", "x")] },
        { status: "failed" },
      ),
    ).toBe("Retried with steering");
  });
});
