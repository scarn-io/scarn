import {
  afterEach,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
} from "bun:test";
import type { ConversationContract } from "@scarn/api/frontend-contracts";
import {
  buildChat,
  chatApi,
  chatTaskPage,
  COMMIT,
  failWith,
  ok,
  resetChatPage,
  runId,
  serve,
} from "./task-page-chat-test-support";

Object.assign(globalThis, { Event: window.Event });

const { act, cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { DELETE_CONFIRMATION_TEXT } = await import("./task-chat-extras");
const { INBOX_CHANGED_EVENT } = await import("@/components/inbox/inbox-api");

const renderPage = async () => {
  const view = await act(async () => render(await chatTaskPage()));
  await view.findAllByText("Where is auth handled?");
  return view;
};

type View = Awaited<ReturnType<typeof renderPage>>;

const sidebar = (view: View) => {
  const [extras] = view.getAllByTestId("task-chat-extras");
  if (!extras) throw new Error("No chat extras");
  return extras;
};

const blockedReason = (view: View) =>
  view.getByTestId("chat-reply-blocked").textContent;

describe("TaskPage for a chat", () => {
  beforeEach(() => {
    resetChatPage();
  });

  afterEach(() => {
    cleanup();
  });

  describe("reply box", () => {
    for (const state of ["queued", "running", "retry_queued"] as const) {
      test(`${state}: closed while the agent works`, async () => {
        serve(buildChat({ state }));
        const view = await renderPage();

        expect(view.queryByLabelText("Message Scarn")).toBeNull();
        expect(blockedReason(view)).toBe("The agent is working…");
      });
    }

    test("waiting: open", async () => {
      const view = await renderPage();

      expect(view.getByLabelText("Message Scarn")).toBeTruthy();
      expect(view.queryByTestId("chat-reply-blocked")).toBeNull();
    });

    test("without canReply: says only members can reply, with no End or Delete", async () => {
      serve(
        buildChat({
          capabilities: {
            canReply: false,
            canRetry: false,
            canEnd: false,
            canDelete: false,
          },
        }),
      );
      const view = await renderPage();

      expect(view.queryByLabelText("Message Scarn")).toBeNull();
      expect(blockedReason(view)).toBe("Only project members can reply");
      expect(view.queryByRole("button", { name: "End" })).toBeNull();
      expect(view.queryByRole("button", { name: "Delete" })).toBeNull();
    });

    test("ended: read-only, with Delete but no End", async () => {
      serve(buildChat({ state: "ended" }));
      const view = await renderPage();

      expect(blockedReason(view)).toBe("This conversation has ended");
      expect(view.queryByLabelText("Message Scarn")).toBeNull();
      expect(view.queryByRole("button", { name: "End" })).toBeNull();
      expect(view.getAllByRole("button", { name: "Delete" })).toHaveLength(1);
    });

    test("a reply posts and the chat refreshes from the response", async () => {
      chatApi.reply = () => ok(buildChat({ state: "queued" }));
      const view = await renderPage();

      const input = view.getByLabelText("Message Scarn");
      fireEvent.focusIn(input);
      fireEvent.change(input, { target: { value: "And sessions?" } });
      fireEvent.keyUp(input);
      fireEvent.click(view.getByRole("button", { name: "Send reply" }));

      await waitFor(() => {
        expect(chatApi.replyBodies).toEqual([{ body: "And sessions?" }]);
      });
      await waitFor(() => {
        expect(blockedReason(view)).toBe("The agent is working…");
      });
    });
  });

  describe("failed turn", () => {
    const failed = (overrides: Partial<ConversationContract> = {}) =>
      buildChat({
        state: "failed",
        latestRun: { id: runId, status: "failed", reason: "initial" },
        error: {
          code: "COMMIT_MISSING",
          message: "The pinned commit is gone.",
        },
        ...overrides,
      });

    test("shows the reason and Retry above the closed reply box", async () => {
      serve(failed());
      const view = await renderPage();

      const failure = view.getByTestId("chat-failure");
      expect(
        within(failure).getByText("The pinned commit is gone."),
      ).toBeTruthy();
      expect(
        within(failure).getByRole("button", { name: "Retry" }),
      ).toBeTruthy();
      expect(blockedReason(view)).toBe("Retry to continue");
      expect(
        failure.compareDocumentPosition(view.getByTestId("chat-reply-blocked")),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    test("without canRetry, says an execution manager can retry", async () => {
      serve(
        failed({
          capabilities: {
            canReply: true,
            canRetry: false,
            canEnd: false,
            canDelete: false,
          },
        }),
      );
      const view = await renderPage();

      expect(view.getByText("An execution manager can retry")).toBeTruthy();
      expect(
        within(view.getByTestId("chat-failure")).queryByRole("button", {
          name: "Retry",
        }),
      ).toBeNull();
    });

    test("Retry posts the latest run id", async () => {
      serve(failed());
      chatApi.retry = () => ok(buildChat({ state: "retry_queued" }));
      const view = await renderPage();

      fireEvent.click(
        within(view.getByTestId("chat-failure")).getByRole("button", {
          name: "Retry",
        }),
      );

      await waitFor(() => {
        expect(chatApi.retryBodies).toEqual([{ expectedLatestRunId: runId }]);
      });
      await waitFor(() => {
        expect(view.queryByTestId("chat-failure")).toBeNull();
      });
    });

    test("a 409 on Retry reads the chat again", async () => {
      serve(failed());
      chatApi.retry = () => failWith(409, "CONVERSATION_RETRY_STALE");
      const view = await renderPage();
      const reads = chatApi.getCalls;

      serve(buildChat({ state: "running" }));
      fireEvent.click(
        within(view.getByTestId("chat-failure")).getByRole("button", {
          name: "Retry",
        }),
      );

      await waitFor(() => {
        expect(chatApi.getCalls).toBeGreaterThan(reads);
      });
      await waitFor(() => {
        expect(blockedReason(view)).toBe("The agent is working…");
      });
    });
  });

  describe("sidebar", () => {
    test("shows the repo and commit, and copies the full commit", async () => {
      const written: string[] = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: (text: string) => {
            written.push(text);
            return Promise.resolve();
          },
        },
      });
      const view = await renderPage();

      const context = within(sidebar(view)).getByTestId("chat-context");
      expect(context.textContent).toContain("acme/demo");
      expect(context.textContent).toContain("main");
      expect(context.textContent).toContain(COMMIT.slice(0, 12));
      expect(context.textContent).not.toContain(COMMIT);

      await act(async () => {
        fireEvent.click(
          within(sidebar(view)).getByRole("button", {
            name: "Copy full commit",
          }),
        );
        await Promise.resolve();
      });
      expect(written).toEqual([COMMIT]);
    });

    test("before a pin, says the commit resolves when execution starts", async () => {
      serve(
        buildChat({
          state: "queued",
          latestRun: null,
          context: {
            kind: "project_repo",
            repository: "https://github.com/acme/demo",
            branch: null,
            commit: null,
            pinnedAt: null,
          },
        }),
      );
      const view = await renderPage();

      expect(
        within(sidebar(view)).getByText(/Resolved when execution starts/),
      ).toBeTruthy();
      expect(
        view.queryByRole("button", { name: "Copy full commit" }),
      ).toBeNull();
    });

    test("a Task without a chat shows no chat extras", async () => {
      serve(buildChat({ state: undefined, capabilities: undefined }));
      const view = await renderPage();

      expect(view.queryByTestId("task-chat-extras")).toBeNull();
    });

    test("End confirms, posts, and leaves the chat read-only", async () => {
      const view = await renderPage();

      fireEvent.click(view.getByRole("button", { name: "End" }));
      expect(chatApi.endCalls).toBe(0);
      const dialog = await view.findByRole("dialog", {
        name: "End this conversation?",
      });
      fireEvent.click(
        within(dialog).getByRole("button", { name: "End conversation" }),
      );

      await waitFor(() => {
        expect(chatApi.endCalls).toBe(1);
      });
      await waitFor(() => {
        expect(blockedReason(view)).toBe("This conversation has ended");
      });
      expect(view.queryByLabelText("Message Scarn")).toBeNull();
    });

    test("Delete shows the exact warning, tells run lists to refresh, then goes back to Runs", async () => {
      let changes = 0;
      const onChanged = () => {
        changes += 1;
      };
      window.addEventListener(INBOX_CHANGED_EVENT, onChanged);
      onTestFinished(() => {
        window.removeEventListener(INBOX_CHANGED_EVENT, onChanged);
      });
      const view = await renderPage();

      fireEvent.click(view.getByRole("button", { name: "Delete" }));
      const dialog = await view.findByRole("dialog", {
        name: "Delete this conversation?",
      });
      expect(DELETE_CONFIRMATION_TEXT).toBe(
        "Deleted conversations can't be recovered.",
      );
      expect(within(dialog).getByText(DELETE_CONFIRMATION_TEXT)).toBeTruthy();
      expect(chatApi.deleteCalls).toBe(0);
      fireEvent.click(
        within(dialog).getByRole("button", { name: "Delete conversation" }),
      );

      await waitFor(() => {
        expect(chatApi.pushes).toEqual(["/alice/demo/runs"]);
      });
      expect(chatApi.deleteCalls).toBe(1);
      expect(changes).toBe(1);
    });
  });
});
