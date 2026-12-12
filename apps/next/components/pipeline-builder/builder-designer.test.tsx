/**
 * The builder's designer chat: describing a pipeline opens one, the chat
 * column shows it with a composer (closed while no machine is online), and
 * a draft saved during a turn updates the graph before the reply, noted
 * under the reply once it arrives.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  SESSION_ID,
  bugRepro,
  cleanup,
  draftOf,
  fireEvent,
  renderBuilder,
  renderSession,
  resetBuilderState,
  runId,
  saveButton,
  state,
  waitFor,
  within,
} from "./builder-page-test-support";

const PROMPT = "Describe what should happen, and when";

describe("BuilderPage designer chat", () => {
  beforeEach(() => {
    resetBuilderState();
  });

  afterEach(() => {
    cleanup();
  });

  test("describing a pipeline opens a designer chat and puts its session in the URL", async () => {
    const view = renderBuilder();
    await view.findByRole("list", { name: "Starters" });

    fireEvent.change(view.getByRole("textbox", { name: PROMPT }), {
      target: { value: "  Triage new bugs every morning  " },
    });
    fireEvent.click(view.getByRole("button", { name: "Describe it" }));

    await waitFor(() => {
      expect(state.pushed).toEqual([
        `/alice/demo/pipelines/new?session=${SESSION_ID}`,
      ]);
    });
    expect(state.opens).toEqual([{ body: "Triage new bugs every morning" }]);
  });

  test("describing is blocked while no machine is online", async () => {
    state.presence = "offline";
    const view = renderBuilder();

    expect(await view.findByText(/No machine is online/)).toBeTruthy();
    const prompt = view.getByRole("textbox", {
      name: PROMPT,
    }) as HTMLTextAreaElement;
    expect(prompt.disabled).toBe(true);
    expect(
      (view.getByRole("button", { name: "Describe it" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(state.opens).toEqual([]);
  });

  test("the chat column shows the chat's messages and sends follow-ups", async () => {
    state.chat = {
      state: "waiting",
      messages: [
        { authorKind: "person", body: "Triage new bugs" },
        { authorKind: "agent", body: "Here is a first draft." },
      ],
    };
    const view = renderSession(null);

    const chat = within(await view.findByRole("region", { name: "Chat" }));
    expect(await chat.findByText("Here is a first draft.")).toBeTruthy();
    expect(chat.getByText("Triage new bugs")).toBeTruthy();

    fireEvent.change(chat.getByRole("textbox", { name: "Message Scarn" }), {
      target: { value: "Skip the review step" },
    });
    fireEvent.click(chat.getByRole("button", { name: "Send reply" }));

    await waitFor(() => {
      expect(state.sent).toEqual(["Skip the review step"]);
    });
  });

  test("sending is blocked while no machine is online", async () => {
    state.presence = "offline";
    state.chat = {
      state: "waiting",
      messages: [{ authorKind: "agent", body: "Here is a first draft." }],
    };
    const view = renderSession(null);

    const chat = within(await view.findByRole("region", { name: "Chat" }));
    expect(await chat.findByText(/No machine is online/)).toBeTruthy();
    expect(chat.queryByRole("textbox", { name: "Message Scarn" })).toBeNull();
  });

  test("a starter's chat notes its first draft at the top", async () => {
    const view = renderSession();

    const chat = within(await view.findByRole("region", { name: "Chat" }));
    expect(
      await chat.findByText(
        (_, node) =>
          node?.textContent ===
          `Draft 1 · the ${bugRepro().name} starter · View`,
        { selector: "span" },
      ),
    ).toBeTruthy();
  });

  test("a described session with no draft yet shows the empty graph and disables Save", async () => {
    state.latest = null;
    state.chat = {
      state: "running",
      messages: [{ authorKind: "person", body: "Triage new bugs" }],
    };
    const view = renderSession(null);

    expect(
      await view.findByText(/The draft appears here as soon as/),
    ).toBeTruthy();
    expect(view.queryByRole("list", { name: "Pipeline graph" })).toBeNull();
    expect(saveButton(view).disabled).toBe(true);
    expect(await view.findByText("Working…")).toBeTruthy();
    expect(state.drafts).toEqual([]);
  });

  test("the graph updates during a turn, and the chat notes the draft under the reply that saved it", async () => {
    const starter = bugRepro();
    state.chat = {
      state: "running",
      messages: [{ authorKind: "person", body: "Drop the fix step" }],
    };
    const edited = structuredClone(starter.pipeline);
    const nodes = edited["nodes"] as Record<string, Record<string, unknown>>;
    delete nodes["fix"];
    const testNode = nodes["test"];
    if (testNode) testNode["next"] = { routes: [{ to: "done" }] };
    const review = nodes["review"];
    if (review) review["next"] = { routes: [{ to: "done" }] };
    state.onChatRead = () => {
      if (state.chatReads === 2) {
        state.latest = { ...draftOf(starter), pipeline: edited };
        state.history = [
          {
            number: 1,
            savedByTaskRunId: null,
            createdAt: state.draft.createdAt,
            latest: draftOf(starter),
          },
        ];
        state.draft = {
          ...state.draft,
          number: 2,
          savedByTaskRunId: runId(1),
        };
      }
      if (state.chatReads === 4) {
        state.chat = {
          state: "waiting",
          messages: [
            ...state.chat.messages,
            {
              authorKind: "agent",
              body: "Done: no fix step.",
              taskRunId: runId(1),
            },
          ],
        };
      }
    };
    const view = renderSession(null, { active: 20, idle: 60_000 });

    const graph = await view.findByRole("list", { name: "Pipeline graph" });
    expect(within(graph).getByText("fix")).toBeTruthy();
    expect(await view.findByText("Working…")).toBeTruthy();

    await view.findByText(/^Saved draft 2\b/);
    await waitFor(() => {
      expect(
        within(view.getByRole("list", { name: "Pipeline graph" })).queryByText(
          "fix",
        ),
      ).toBeNull();
    });
    expect(view.queryByText("Done: no fix step.")).toBeNull();
    const reply = await view.findByText("Done: no fix step.");
    await waitFor(() => {
      expect(
        reply.compareDocumentPosition(view.getByText(/^Saved draft 2\b/)) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
    expect(view.getAllByText(/^Saved draft 2\b/)).toHaveLength(1);
    const readsAfterTurn = state.latestReads;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(state.latestReads).toBe(readsAfterTurn);
  });

  test("the draft header says where it was drafted", async () => {
    state.draft = {
      ...state.draft,
      machineName: "alice-laptop",
      provider: "anthropic",
    };
    const view = renderSession(null);

    expect(
      await view.findByText("Drafted on alice-laptop with anthropic"),
    ).toBeTruthy();
  });

  test("a starter's draft has no drafted-on header", async () => {
    const view = renderSession();

    await view.findByRole("list", { name: "Pipeline graph" });
    expect(view.queryByText(/Drafted on/)).toBeNull();
  });

  test("a saved latest draft shows Saved", async () => {
    state.draft = { ...state.draft, saved: true };
    const view = renderSession(null);

    await view.findByRole("list", { name: "Pipeline graph" });
    const button = saveButton(view, "Saved");
    expect(button.disabled).toBe(true);
  });
});
