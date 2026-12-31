import { beforeEach, describe, expect, onTestFinished, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  askTaskId,
  buildExecution,
  conversationId,
  executionId,
  fx,
  getTaskMock,
  postMessageMock,
  projectId,
  reviewVisitId,
  taskId,
} from "./execution-detail-view-fixtures";
import {
  INBOX_CHANGED_EVENT,
  WRITER,
  conversationLines,
  fireEvent,
  flushAsyncWork,
  pushMock,
  quoteAgentText,
  type render,
  renderDetailView,
  setUpDetailViewTests,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunExecution,
  buildTask,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";
import { RUN_NOT_SETTLED_REASON } from "./execution-step-action-guards";
import { sideLaneRun } from "./rerun-preview.test-helpers";

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  describe("step message box", () => {
    const messageInput = (view: ReturnType<typeof render>) =>
      view.getByLabelText("Message to this step") as HTMLTextAreaElement;
    const openComposer = async (view: ReturnType<typeof render>) => {
      const retry = await waitFor(() =>
        view.getByRole("button", { name: "Retry with steering" }),
      );
      fireEvent.click(retry);
      await waitFor(() => {
        expect(messageInput(view).disabled).toBe(false);
      });
    };
    const sendButton = (view: ReturnType<typeof render>) =>
      view.getByRole("button", {
        name: "Send & re-run from here",
      }) as HTMLButtonElement;

    beforeEach(() => {
      fx.currentSearchParamsString = "step=review";
      fx.currentPathname = `/tester/demo/runs/${executionId}`;
    });

    test("a settled step ends with Retry with steering and Ask", async () => {
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(
          view.getByRole("button", { name: "Ask a question about this" }),
        ).toBeTruthy();
      });
      expect(
        view.getByRole("button", { name: "Retry with steering" }),
      ).toBeTruthy();
      expect(view.queryByLabelText("Message to this step")).toBeNull();
      await flushAsyncWork();
    });

    test("Ask starts a Chat about the step's Task, tells run lists to refresh, and opens it", async () => {
      fx.currentExecution = buildExecution("succeeded", {
        workBranch: "scarn/review-abc123",
      });
      let changes = 0;
      const onChanged = () => {
        changes += 1;
      };
      window.addEventListener(INBOX_CHANGED_EVENT, onChanged);
      onTestFinished(() => {
        window.removeEventListener(INBOX_CHANGED_EVENT, onChanged);
      });
      const view = renderDetailView(WRITER);

      fireEvent.click(
        await waitFor(() =>
          view.getByRole("button", { name: "Ask a question about this" }),
        ),
      );
      const input = view.getByLabelText(
        "Your question about this step",
      ) as HTMLTextAreaElement;
      fireEvent.change(input, { target: { value: "Why skip the tests?" } });
      fireEvent.click(view.getByRole("button", { name: "Ask" }));

      await waitFor(() => {
        expect(pushMock).toHaveBeenCalledWith(
          `/tester/demo/runs/tasks/${askTaskId}`,
        );
      });
      const askedTaskId = buildTask({ id: taskId, projectId }).taskId;
      expect(fx.createdConversationBodies).toEqual([
        {
          body: [
            `About Task ${askedTaskId} (Review), work branch scarn/review-abc123.`,
            "Read it with scarn-get-task and scarn-get-task-transcript.",
            "",
            "Why skip the tests?",
          ].join("\n"),
        },
      ]);
      expect(changes).toBe(1);
      expect(postMessageMock).not.toHaveBeenCalled();
      await flushAsyncWork();
    });

    test("a free-form step whose Task finished offers Retry with steering and Ask", async () => {
      fx.conversationStatus = "ended";
      fx.conversationEndsWith = "conversation";
      fx.currentExecution = buildRunExecution({
        id: executionId,
        visits: [
          buildVisit({
            id: reviewVisitId,
            nodeId: "review",
            tasks: [buildVisitTask({ taskId })],
            conversationId: parseUuidV7(conversationId),
          }),
        ],
      });
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(
          view.getByRole("button", { name: "Ask a question about this" }),
        ).toBeTruthy();
      });
      expect(
        view.getByRole("button", { name: "Retry with steering" }),
      ).toBeTruthy();
      await flushAsyncWork();
    });

    test("posts the message to the selected visit and clears the box", async () => {
      const view = renderDetailView(WRITER);

      await openComposer(view);
      fireEvent.change(messageInput(view), {
        target: { value: "Use the v2 API" },
      });
      fireEvent.click(sendButton(view));

      await waitFor(() => {
        expect(postMessageMock).toHaveBeenCalledTimes(1);
      });
      expect(fx.messageVisitId).toBe(reviewVisitId);
      expect(fx.messageBody).toEqual({ body: "Use the v2 API" });
      await waitFor(() => {
        expect(messageInput(view).value).toBe("");
      });
      await flushAsyncWork();
    });

    test("is hidden without executions:write", async () => {
      const view = renderDetailView();

      await waitFor(() => {
        expect(getTaskMock).toHaveBeenCalled();
      });
      await flushAsyncWork();

      expect(view.queryByLabelText("Message to this step")).toBeNull();
      expect(
        view.queryByRole("button", { name: "Retry with steering" }),
      ).toBeNull();
    });

    test("is hidden while the visit's task is running", async () => {
      fx.currentExecution = buildExecution("running");

      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(getTaskMock).toHaveBeenCalled();
      });
      await flushAsyncWork();

      expect(view.queryByLabelText("Message to this step")).toBeNull();
      expect(
        view.queryByRole("button", { name: "Retry with steering" }),
      ).toBeNull();
      expect(
        view.queryByRole("button", { name: "Ask a question about this" }),
      ).toBeNull();
    });

    test("a finished step of a run that hasn't settled disables Retry with the reason and keeps Ask", async () => {
      fx.currentExecution = buildExecution("waiting");
      const view = renderDetailView(WRITER);

      const retry = await waitFor(() =>
        view.getByRole("button", { name: "Retry with steering" }),
      );
      expect(retry.hasAttribute("disabled")).toBe(true);
      const pills = within(view.getByTestId("step-end-pills"));
      expect(pills.getByText(RUN_NOT_SETTLED_REASON)).toBeTruthy();
      fireEvent.click(retry);
      expect(view.queryByLabelText("Message to this step")).toBeNull();

      fireEvent.click(
        view.getByRole("button", { name: "Ask a question about this" }),
      );
      fireEvent.change(view.getByLabelText("Your question about this step"), {
        target: { value: "Why skip the tests?" },
      });
      fireEvent.click(view.getByRole("button", { name: "Ask" }));
      await waitFor(() => {
        expect(fx.createdConversationBodies).toHaveLength(1);
      });
      expect(postMessageMock).not.toHaveBeenCalled();
      await flushAsyncWork();
    });

    test("shows the server's 422 detail and keeps the text", async () => {
      fx.messageResponse = () => ({
        data: null,
        error: {
          value: {
            status: 422,
            detail: "Cannot message this visit: the run still has live work",
          },
        },
      });

      const view = renderDetailView(WRITER);

      await openComposer(view);
      fireEvent.change(messageInput(view), {
        target: { value: "Use the v2 API" },
      });
      fireEvent.click(sendButton(view));

      await waitFor(() => {
        expect(
          view.getByText(
            "Cannot message this visit: the run still has live work",
          ),
        ).toBeTruthy();
      });
      expect(messageInput(view).value).toBe("Use the v2 API");
      await flushAsyncWork();
    });

    test("quoting selected agent text sends it as quoteText and clears the quote", async () => {
      fx.logLines = conversationLines([
        { kind: "message", id: "m2", role: "assistant", createdMs: 2 },
        {
          kind: "text",
          messageId: "m2",
          partId: "p2",
          role: "assistant",
          text: "The v1 client is deprecated.",
        },
      ]);
      const view = renderDetailView(WRITER);
      await waitFor(() => {
        expect(
          view.getByRole("button", { name: "Retry with steering" }),
        ).toBeTruthy();
      });
      await quoteAgentText(view, "The v1 client is deprecated.", 4, 13);
      expect(view.getByTestId("composer-quote").textContent).toBe("v1 client");

      fireEvent.change(messageInput(view), {
        target: { value: "Use the v2 API" },
      });
      fireEvent.keyDown(messageInput(view), { key: "Enter", metaKey: true });

      await waitFor(() => {
        expect(postMessageMock).toHaveBeenCalledTimes(1);
      });
      expect(fx.messageBody).toEqual({
        body: "Use the v2 API",
        quoteText: "v1 client",
      });
      await waitFor(() => {
        expect(view.queryByRole("button", { name: "Remove quote" })).toBeNull();
      });
      await flushAsyncWork();
    });

    test("the consequence line names the steps the send re-runs", async () => {
      const view = renderDetailView(WRITER);

      await openComposer(view);
      fireEvent.change(messageInput(view), { target: { value: "Go" } });
      expect(
        view.getByText("Re-runs Review · asks again: approve"),
      ).toBeTruthy();
      await flushAsyncWork();
    });

    test("the consequence line leaves out a merge the run's version says the lane can't reach", async () => {
      const { execution, version } = sideLaneRun();
      fx.currentVersion = () => version;
      fx.currentExecution = {
        ...execution,
        id: parseUuidV7(executionId),
        visits: execution.visits.map((visit) =>
          visit.nodeId === "notify"
            ? { ...visit, tasks: [buildVisitTask({ taskId })] }
            : visit,
        ),
      };
      fx.currentSearchParamsString = "step=notify";
      const view = renderDetailView(WRITER);

      await openComposer(view);
      fireEvent.change(messageInput(view), { target: { value: "Go" } });
      expect(view.getByText("Re-runs Notify")).toBeTruthy();
      await flushAsyncWork();
    });
  });
});
