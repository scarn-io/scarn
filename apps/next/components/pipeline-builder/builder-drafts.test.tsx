/**
 * The builder's draft history (decision 21): each draft is noted under the
 * AI message whose run saved it, View shows an older draft read-only under
 * a banner, and Restore saves it again as the newest draft, leaving the
 * history alone.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import {
  bugRepro,
  cleanup,
  draftOf,
  fireEvent,
  problem,
  renderSession,
  resetBuilderState,
  runId,
  saveButton,
  state,
  waitFor,
  within,
} from "./builder-page-test-support";

/** The bug-repro pipeline without its fix step. */
function withoutFix(): AnyJsonObject {
  const edited = structuredClone(bugRepro().pipeline);
  const nodes = edited["nodes"] as Record<string, Record<string, unknown>>;
  delete nodes["fix"];
  const testNode = nodes["test"];
  if (testNode) testNode["next"] = { routes: [{ to: "done" }] };
  const review = nodes["review"];
  if (review) review["next"] = { routes: [{ to: "done" }] };
  return edited;
}

/** A described session: draft 1 by run 1, draft 2 (no fix step) by run 2. */
function twoDrafts(): void {
  const starter = bugRepro();
  state.history = [
    {
      number: 1,
      savedByTaskRunId: runId(1),
      createdAt: "2026-11-01T00:01:00.000Z",
      latest: draftOf(starter),
    },
  ];
  state.latest = { ...draftOf(starter), pipeline: withoutFix() };
  state.draft = {
    ...state.draft,
    number: 2,
    savedByTaskRunId: runId(2),
    createdAt: "2026-11-01T00:03:00.000Z",
  };
  state.chat = {
    state: "waiting",
    messages: [
      { authorKind: "person", body: "Triage new bugs" },
      {
        authorKind: "agent",
        body: "Here is a first draft.",
        taskRunId: runId(1),
      },
      { authorKind: "person", body: "Drop the fix step" },
      { authorKind: "agent", body: "Done: no fix step.", taskRunId: runId(2) },
    ],
  };
}

const follows = (first: Element, second: Element) =>
  (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !==
  0;

const viewLink = (note: HTMLElement) =>
  within(note.parentElement as HTMLElement).getByRole("button", {
    name: "View",
  });

const graph = (view: ReturnType<typeof renderSession>) =>
  within(view.getByRole("list", { name: "Pipeline graph" }));

describe("BuilderPage draft history", () => {
  beforeEach(() => {
    resetBuilderState();
  });

  afterEach(() => {
    cleanup();
  });

  test("each draft is noted under the AI message whose run saved it", async () => {
    twoDrafts();
    const view = renderSession(null);

    const first = await view.findByText(/^Saved draft 1\b/);
    const second = view.getByText(/^Saved draft 2\b/);
    const firstReply = view.getByText("Here is a first draft.");
    const followUp = view.getByText("Drop the fix step");
    const secondReply = view.getByText("Done: no fix step.");
    expect(follows(firstReply, first)).toBe(true);
    expect(follows(first, followUp)).toBe(true);
    expect(follows(secondReply, second)).toBe(true);
  });

  test("View shows an older draft read-only, without Save, until Back to latest", async () => {
    twoDrafts();
    const view = renderSession(null);

    await view.findByRole("list", { name: "Pipeline graph" });
    expect(graph(view).queryByText("fix")).toBeNull();
    fireEvent.click(viewLink(await view.findByText(/^Saved draft 1\b/)));

    const banner = await view.findByRole("status", {
      name: "Viewing an older draft",
    });
    expect(within(banner).getByText(/Viewing draft 1/)).toBeTruthy();
    expect(
      within(banner).getByText(/Save saves the latest draft \(draft 2\)/),
    ).toBeTruthy();
    await waitFor(() => {
      expect(graph(view).getByText("fix")).toBeTruthy();
    });
    expect(view.queryByRole("button", { name: "Save" })).toBeNull();

    fireEvent.click(
      within(banner).getByRole("button", { name: "Back to latest" }),
    );
    await waitFor(() => {
      expect(graph(view).queryByText("fix")).toBeNull();
    });
    expect(
      view.queryByRole("status", { name: "Viewing an older draft" }),
    ).toBeNull();
    expect(saveButton(view).disabled).toBe(false);
  });

  test("viewing the latest draft just shows the latest", async () => {
    twoDrafts();
    const view = renderSession(null);

    fireEvent.click(viewLink(await view.findByText(/^Saved draft 2\b/)));
    expect(
      view.queryByRole("status", { name: "Viewing an older draft" }),
    ).toBeNull();
    expect(saveButton(view)).toBeTruthy();
  });

  test("Restore saves the viewed draft again as the newest, leaving the history alone", async () => {
    twoDrafts();
    const restoredAt = "2026-11-01T00:05:00.000Z";
    state.onDraft = () => {
      const previous = state.latest;
      if (previous === null) return;
      state.history = [
        ...state.history,
        {
          number: state.draft.number,
          savedByTaskRunId: state.draft.savedByTaskRunId,
          createdAt: state.draft.createdAt,
          latest: previous,
        },
      ];
      state.latest = draftOf(bugRepro());
      state.draft = {
        ...state.draft,
        number: 3,
        savedByTaskRunId: null,
        createdAt: restoredAt,
      };
    };
    const view = renderSession(null);

    fireEvent.click(viewLink(await view.findByText(/^Saved draft 1\b/)));
    const banner = await view.findByRole("status", {
      name: "Viewing an older draft",
    });
    await waitFor(() => {
      expect(graph(view).getByText("fix")).toBeTruthy();
    });
    fireEvent.click(within(banner).getByRole("button", { name: "Restore" }));

    const restored = await view.findByText(/^Restored draft 1 as draft 3\b/);
    expect(state.drafts).toHaveLength(1);
    const posted = state.drafts[0] as {
      pipeline: { base: number | null; document: AnyJsonObject };
    };
    expect(posted.pipeline).toEqual({
      base: null,
      document: bugRepro().pipeline,
    });
    expect(
      view.queryByRole("status", { name: "Viewing an older draft" }),
    ).toBeNull();
    expect(graph(view).getByText("fix")).toBeTruthy();
    expect(saveButton(view).disabled).toBe(false);

    expect(view.getByText(/^Saved draft 1\b/)).toBeTruthy();
    expect(view.getByText(/^Saved draft 2\b/)).toBeTruthy();
    expect(follows(view.getByText("Done: no fix step."), restored)).toBe(true);
  });

  test("a Restore that clashes says why and stays on the viewed draft", async () => {
    twoDrafts();
    state.draftResponses = [
      problem(
        409,
        "BUILDER_BUNDLE_BASE_STALE",
        "Someone changed bug-repro since you started.",
      ),
    ];
    const view = renderSession(null);

    fireEvent.click(viewLink(await view.findByText(/^Saved draft 1\b/)));
    const banner = await view.findByRole("status", {
      name: "Viewing an older draft",
    });
    await waitFor(() => {
      expect(graph(view).getByText("fix")).toBeTruthy();
    });
    fireEvent.click(within(banner).getByRole("button", { name: "Restore" }));

    expect(
      await within(banner).findByText(
        "Someone changed bug-repro since you started.",
      ),
    ).toBeTruthy();
    expect(within(banner).getByText(/Viewing draft 1/)).toBeTruthy();
  });

  test("a starter's draft 1 has a View link at the top of the chat", async () => {
    const view = renderSession();
    const chat = within(await view.findByRole("region", { name: "Chat" }));
    const note = await chat.findByText(
      `Draft 1 · the ${bugRepro().name} starter`,
      { exact: false },
    );
    expect(view.queryByText(/^Saved draft 1\b/)).toBeNull();
    expect(viewLink(note)).toBeTruthy();
  });
});
