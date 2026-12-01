import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  conversationEventSchema,
  type ConversationEvent,
} from "@scarn/api/frontend-contracts";
import {
  activitySummary,
  buildThreadItems,
  foldItems,
  runFinalText,
  startPrompt,
  type ActivityEvent,
  type ThreadItem,
} from "./thread-items";

let seq = 0;
const nextId = (prefix: string) => `${prefix}-${String(++seq)}`;

const message = (
  id: string,
  createdMs: number,
  role: "user" | "assistant" = "assistant",
): ConversationEvent => ({ kind: "message", id, role, createdMs });

const text = (
  messageId: string,
  body: string,
  role: "user" | "assistant" = "assistant",
): ConversationEvent => ({
  kind: "text",
  messageId,
  partId: nextId("text"),
  role,
  text: body,
});

const reasoning = (messageId: string, body: string): ConversationEvent => ({
  kind: "reasoning",
  messageId,
  partId: nextId("reasoning"),
  text: body,
});

const tool = (
  messageId: string,
  name: string,
  status: "running" | "completed" = "completed",
): Extract<ConversationEvent, { kind: "tool" }> => ({
  kind: "tool",
  messageId,
  partId: nextId("tool"),
  callId: nextId("call"),
  tool: name,
  status,
});

const types = (items: ThreadItem[]) => items.map((item) => item.type);

describe("buildThreadItems", () => {
  test("text, then tools, then text gives narration, activity, narration", () => {
    const items = buildThreadItems(
      [
        message("m1", 1_000),
        text("m1", "Reading the repo."),
        tool("m1", "read"),
        tool("m1", "bash"),
        message("m2", 39_000),
        text("m2", "Found it."),
      ],
      { running: false },
    );

    expect(types(items)).toEqual(["narration", "activity", "narration"]);
    const activity = items[1];
    expect(activity).toMatchObject({
      type: "activity",
      startMs: 1_000,
      endMs: 39_000,
      active: false,
    });
    expect(
      activity?.type === "activity" ? activity.events.map((e) => e.kind) : [],
    ).toEqual(["tool", "tool"]);
  });

  test("puts a message's text before its tools", () => {
    const items = buildThreadItems(
      [message("m1", 0), tool("m1", "read"), text("m1", "Looking around.")],
      { running: false },
    );

    expect(types(items)).toEqual(["narration", "activity"]);
  });

  test("folds reasoning into the activity row", () => {
    const items = buildThreadItems(
      [
        message("m1", 0),
        text("m1", "Starting."),
        reasoning("m1", "**Checking the logs**"),
        tool("m1", "grep"),
        message("m2", 5_000),
        reasoning("m2", "Thinking more"),
        message("m3", 9_000),
        text("m3", "Done."),
      ],
      { running: false },
    );

    expect(types(items)).toEqual(["narration", "activity", "narration"]);
    const activity = items[1];
    expect(
      activity?.type === "activity" ? activity.events.map((e) => e.kind) : [],
    ).toEqual(["reasoning", "tool", "reasoning"]);
    expect(items[2]).toMatchObject({ type: "narration", text: "Done." });
  });

  test("skips the first user prompt, which becomes the start line", () => {
    const events = [
      message("u1", 0, "user"),
      text("u1", "Investigate the regression.", "user"),
      message("m1", 100),
      text("m1", "On it."),
    ];

    const items = buildThreadItems(events, { running: false });

    expect(types(items)).toEqual(["narration"]);
    expect(items[0]).toMatchObject({ text: "On it." });
    expect(startPrompt(events)).toBe("Investigate the regression.");
  });

  test("skips empty text and empty reasoning", () => {
    const items = buildThreadItems(
      [message("m1", 0), text("m1", "  "), reasoning("m1", "")],
      { running: false },
    );

    expect(items).toEqual([]);
  });

  test("a session error becomes its own item", () => {
    const items = buildThreadItems(
      [
        message("m1", 0),
        text("m1", "Running tests."),
        tool("m1", "bash"),
        { kind: "session-error", message: "provider.internal: boom" },
      ],
      { running: false },
    );

    expect(types(items)).toEqual(["narration", "activity", "session-error"]);
    expect(items[2]).toMatchObject({
      type: "session-error",
      message: "provider.internal: boom",
    });
  });

  test("marks a running run's trailing activity active", () => {
    const events = [
      message("m1", 0),
      text("m1", "Running tests."),
      tool("m1", "bash", "running"),
    ];

    expect(buildThreadItems(events, { running: true }).at(-1)).toMatchObject({
      type: "activity",
      active: true,
      endMs: null,
    });
    expect(buildThreadItems(events, { running: false }).at(-1)).toMatchObject({
      type: "activity",
      active: false,
    });
  });

  test("does not mark activity active once narration follows it", () => {
    const items = buildThreadItems(
      [
        message("m1", 0),
        tool("m1", "bash"),
        message("m2", 1_000),
        text("m2", "Done."),
      ],
      { running: true },
    );

    expect(items[0]).toMatchObject({ type: "activity", active: false });
  });
});

describe("foldItems", () => {
  const narratedRun = (count: number) =>
    buildThreadItems(
      Array.from({ length: count }, (_, index) => {
        const id = `m${String(index)}`;
        return [
          message(id, index * 10_000),
          text(id, `Update ${String(index)}`),
          tool(id, "bash"),
        ];
      }).flat(),
      { running: false },
    );

  test("keeps the last few narrations and counts the hidden ones", () => {
    const items = narratedRun(8);

    const fold = foldItems(items);

    expect(fold).toEqual({ hidden: 5, visibleFrom: 10, durationMs: 50_000 });
    expect(items[10]).toMatchObject({ type: "narration", text: "Update 5" });
  });

  test("honours a custom number of narrations to keep", () => {
    expect(foldItems(narratedRun(8), 2)).toMatchObject({
      hidden: 6,
      visibleFrom: 12,
    });
  });

  test("does not fold a short run", () => {
    expect(foldItems(narratedRun(5))).toBeNull();
  });
});

describe("activitySummary", () => {
  test("counts tools by kind", () => {
    const events: ActivityEvent[] = [
      tool("m", "read"),
      tool("m", "read"),
      tool("m", "read"),
      tool("m", "read"),
      tool("m", "bash"),
      tool("m", "bash"),
      tool("m", "grep"),
      tool("m", "edit"),
      tool("m", "scarn-submit-step-findings"),
    ];

    expect(activitySummary(events)).toEqual({
      label:
        "Ran 2 commands, read 4 files, searched 1 time, edited 1 file, used 1 tool",
      headline: null,
    });
  });

  test("reads as thinking with the last reasoning as headline", () => {
    const events = [
      reasoning("m", "**First idea**"),
      reasoning("m", "**Checking the index**"),
    ] as ActivityEvent[];

    expect(activitySummary(events)).toEqual({
      label: "Thought",
      headline: "Checking the index",
    });
  });
});

describe("a recorded run's final text", () => {
  const fixturePath = join(
    import.meta.dir,
    "../../../../packages/demo-video/fixtures/steps/fix_reproduced_bug/logs.jsonl",
  );
  /** The worker's per-line cap (`MAX_LINE_CONTENT_LENGTH` in `task-log-shipper.ts`). */
  const SHIPPED_LINE_CAP = 12_000;
  const recordedLines = readFileSync(fixturePath, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { stream: string; content: string });

  const eventKey = (event: ConversationEvent) =>
    "partId" in event
      ? `${event.kind}:${event.partId}`
      : "id" in event
        ? `${event.kind}:${event.id}`
        : `${event.kind}:${JSON.stringify(event)}`;

  const eventsOf = (contents: string[]): ConversationEvent[] => {
    const byKey = new Map<string, ConversationEvent>();
    for (const content of contents) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        continue;
      }
      const result = conversationEventSchema.safeParse(parsed);
      if (result.success) byKey.set(eventKey(result.data), result.data);
    }
    return [...byKey.values()];
  };

  const shipped = (content: string) =>
    content.length > SHIPPED_LINE_CAP
      ? `${content.slice(0, SHIPPED_LINE_CAP)}… [truncated]`
      : content;

  const conversationContents = recordedLines
    .filter((line) => line.stream === "conversation")
    .map((line) => line.content);
  const recordedEvents = eventsOf(conversationContents);
  const recordedFinal = runFinalText(recordedEvents);

  const withFinalText = (finalText: string) =>
    eventsOf(
      conversationContents.map((content) => {
        const event = JSON.parse(content) as ConversationEvent;
        if (event.kind !== "text" || event.text.trim() !== recordedFinal) {
          return content;
        }
        return shipped(JSON.stringify({ ...event, text: finalText }));
      }),
    );

  const lastNarration = (events: ConversationEvent[]) =>
    buildThreadItems(events, { running: false })
      .filter((item) => item.type === "narration")
      .at(-1);

  test("ends with the message the agent stopped on, as the last narration", () => {
    expect(recordedFinal).toStartWith("Fixed `server.mjs`");
    expect(lastNarration(recordedEvents)?.text.trim()).toBe(
      recordedFinal ?? "",
    );
  });

  test("holds a message over 10,000 characters in full", () => {
    const long =
      `${recordedFinal ?? ""}\n\n${"More detail. ".repeat(800)}`.trim();
    expect(long.length).toBeGreaterThan(10_000);
    const events = withFinalText(long);

    expect(runFinalText(events)).toBe(long);
    expect(lastNarration(events)?.text).toBe(long);
  });

  test("loses a message too long for one log line, so the work shows no final text", () => {
    const tooLong = "x".repeat(SHIPPED_LINE_CAP);
    const events = withFinalText(tooLong);

    expect(runFinalText(events)).toBeNull();
    expect(lastNarration(events)?.text).not.toBe(tooLong);
  });
});

describe("runFinalText", () => {
  test("joins the latest assistant message's text parts, trimmed", () => {
    expect(
      runFinalText([
        message("m1", 1_000),
        text("m1", "Earlier."),
        message("u1", 2_000, "user"),
        text("u1", "Carry on.", "user"),
        message("m2", 3_000),
        text("m2", "First part."),
        tool("m2", "bash"),
        text("m2", "Second part.\n"),
      ]),
    ).toBe("First part.\nSecond part.");
  });

  test("is null when the latest assistant message has no text", () => {
    expect(
      runFinalText([
        message("m1", 1_000),
        text("m1", "Earlier."),
        message("m2", 2_000),
        tool("m2", "bash"),
      ]),
    ).toBeNull();
  });
});
