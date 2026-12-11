import { beforeEach, describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  approveVisitId,
  buildExecution,
  buildThreadRun,
  conversationId,
  executionId,
  fx,
  getLogsMock,
  postCommentMock,
  postConversationMessageMock,
  postMessageMock,
  questionCommentId,
  questionId,
  reviewVisitId,
  taskId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  fireEvent,
  flushAsyncWork,
  type render,
  renderDetailView,
  setUpDetailViewTests,
  waitFor,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunExecution,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  describe("reply wait", () => {
    const buildReplyWait = (
      resolved: { replied: boolean; body: string | null } | null,
    ): PipelineExecutionContract => {
      const base = buildExecution(resolved ? "succeeded" : "waiting");
      return {
        ...base,
        visits: base.visits.map((visit) =>
          visit.id === approveVisitId
            ? {
                ...visit,
                waitFor: "reply" as const,
                actions: null,
                status: resolved
                  ? ("succeeded" as const)
                  : ("waiting" as const),
                result: resolved ? { ...resolved, commentId: null } : null,
                resolvedAt: resolved ? "2026-06-05T12:00:20.000Z" : null,
                questions: [
                  {
                    questionId: parseUuidV7(questionId),
                    commentId: parseUuidV7(questionCommentId),
                    body: "Which browser was it?",
                    answerBody: null,
                    status: resolved
                      ? resolved.replied
                        ? ("answered" as const)
                        : ("not_needed" as const)
                      : ("open" as const),
                  },
                ],
              }
            : visit,
        ),
      };
    };

    beforeEach(() => {
      fx.currentExecution = buildReplyWait(null);
      fx.currentSearchParamsString = "step=approve";
    });

    test("shows the question with a link to its comment, and no decision controls", async () => {
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByText("Which browser was it?")).toBeTruthy();
      });
      expect(view.getByText("Waiting for reply")).toBeTruthy();
      expect(
        view
          .getByRole("link", { name: "View on the work item" })
          .getAttribute("href"),
      ).toEndWith(`#comment-${questionCommentId}`);
      expect(view.queryByRole("button", { name: /^Approve/ })).toBeNull();
      expect(view.queryByRole("button", { name: /^Reject/ })).toBeNull();
      await flushAsyncWork();
    });

    test("a wait continued without a reply says so", async () => {
      fx.currentExecution = buildReplyWait({ replied: false, body: null });

      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByText("Continued without a reply")).toBeTruthy();
      });
      await flushAsyncWork();
    });

    test("an answered wait shows the reply", async () => {
      fx.currentExecution = buildReplyWait({ replied: true, body: "Firefox" });

      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByText("Replied")).toBeTruthy();
      });
      expect(view.getByText("Firefox")).toBeTruthy();
      await flushAsyncWork();
    });
  });

  describe("step conversation", () => {
    const COMMENTER = ["comments:write"];
    const replyInput = (view: ReturnType<typeof render>) =>
      view.getByLabelText("Message Review") as HTMLTextAreaElement;

    beforeEach(() => {
      fx.currentExecution = buildRunExecution({
        id: executionId,
        runStatus: "waiting",
        status: "waiting",
        visits: [
          buildVisit({
            id: reviewVisitId,
            nodeId: "review",
            status: "waiting",
            tasks: [buildVisitTask({ taskId, status: "yielded" })],
            conversationId: parseUuidV7(conversationId),
          }),
        ],
      });
      fx.threadResponse = () => ({
        visitId: reviewVisitId,
        nodeId: "review",
        runs: [buildThreadRun({ status: "yielded" })],
      });
      fx.currentSearchParamsString = "step=review";
      fx.currentPathname = `/tester/demo/runs/${executionId}`;
    });

    test("shows the run's work and the conversation in one timeline", async () => {
      const view = renderDetailView(COMMENTER);

      await waitFor(() => {
        expect(view.getByText("SAML only, or SAML and OIDC?")).toBeTruthy();
      });
      expect(view.getByTestId("step-timeline")).toBeTruthy();
      expect(view.queryByText("Attempts")).toBeNull();
      expect(view.queryByText("Run 1")).toBeNull();
      await waitFor(() => {
        expect(getLogsMock).toHaveBeenCalledWith(taskId);
      });
      await flushAsyncWork();
    });

    test("Show work opens that attempt's transcript", async () => {
      const view = renderDetailView(COMMENTER);

      await waitFor(() => {
        expect(view.getByRole("button", { name: "Show work" })).toBeTruthy();
      });
      fireEvent.click(view.getByRole("button", { name: "Show work" }));

      await waitFor(() => {
        expect(getLogsMock).toHaveBeenCalledWith(taskId);
      });
      await flushAsyncWork();
    });

    test("a reply goes to the conversation with only comments:write", async () => {
      const view = renderDetailView(COMMENTER);

      await waitFor(() => {
        expect(replyInput(view).disabled).toBe(false);
      });
      expect(view.queryByLabelText("Message to this step")).toBeNull();
      fireEvent.change(replyInput(view), { target: { value: "Both, please" } });
      fireEvent.click(view.getByRole("button", { name: "Send reply" }));

      await waitFor(() => {
        expect(postConversationMessageMock).toHaveBeenCalledTimes(1);
      });
      expect(fx.conversationMessageBodies).toEqual([{ body: "Both, please" }]);
      expect(postMessageMock).not.toHaveBeenCalled();
      expect(postCommentMock).not.toHaveBeenCalled();
      await waitFor(() => {
        expect(replyInput(view).value).toBe("");
      });
      await flushAsyncWork();
    });

    test("without comments:write there's no reply box", async () => {
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByText("SAML only, or SAML and OIDC?")).toBeTruthy();
      });
      expect(view.queryByLabelText("Message Review")).toBeNull();
      expect(
        view.queryByRole("button", { name: "Retry with steering" }),
      ).toBeNull();
      await flushAsyncWork();
    });
  });
});
