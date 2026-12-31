import { beforeEach, describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  buildThreadRun,
  conversationId,
  executionId,
  followUpTaskId,
  fx,
  reviewVisitId,
  taskId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  flushAsyncWork,
  renderDetailView,
  rerenderDetailView,
  setUpDetailViewTests,
  waitFor,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

const REVIEW_TWO_ID = "019e9a92-b432-73e8-9341-3519156fa752";
const REVIEW_THREE_ID = "019e9a92-b432-73e8-9341-3519156fa753";
const THIRD_TASK_ID = "019e9a92-b432-73e8-9341-3519156fa754";
const at = (second: number) =>
  `2026-06-05T12:00:${String(second).padStart(2, "0")}.000Z`;
const PERMISSIONS = [...WRITER, "comments:write"];

const replacedIn = (attempt: number) => ({
  status: "superseded" as const,
  supersededInAttempt: attempt,
  statusBeforeSuperseded: "succeeded" as const,
});

const attemptButtons = (
  view: ReturnType<typeof renderDetailView>,
  name: string,
) => view.getAllByRole("button", { name: new RegExp(`^${name}, `) });

describe("ExecutionDetailView attempts", () => {
  setUpDetailViewTests();

  describe("a step steered twice", () => {
    const message = (suffix: string, body: string, second: number) => ({
      id: `019e9a92-b432-73e8-9341-3519156fa7${suffix}`,
      authorKind: "person",
      kind: "steer",
      quoteText: null,
      authorName: "me",
      taskRunId: null,
      body,
      createdAt: at(second),
    });
    const review = (
      id: string,
      task: string,
      attemptNumber: number,
      overrides: Partial<Parameters<typeof buildVisit>[0]>,
    ) =>
      buildVisit({
        id,
        nodeId: "review",
        attemptNumber,
        conversationId: parseUuidV7(conversationId),
        tasks: [
          buildVisitTask({
            taskId: task,
            startedAt: at(attemptNumber * 10),
            completedAt: at(attemptNumber * 10 + 5),
          }),
        ],
        result: { ok: true, summary: `result ${String(attemptNumber)}` },
        resultTaskId: parseUuidV7(task),
        createdAt: at(attemptNumber * 10),
        ...overrides,
      });

    beforeEach(() => {
      fx.currentExecution = buildRunExecution({
        id: executionId,
        attemptNumber: 3,
        runStatus: "waiting",
        status: "waiting",
        attempts: [
          buildRunAttempt({ number: 1, startedAt: at(9) }),
          buildRunAttempt({ number: 2, kind: "steer", startedAt: at(20) }),
          buildRunAttempt({
            number: 3,
            kind: "steer",
            status: "waiting",
            startedAt: at(30),
          }),
        ],
        visits: [
          review(reviewVisitId, taskId, 1, replacedIn(2)),
          review(REVIEW_TWO_ID, followUpTaskId, 2, replacedIn(3)),
          review(REVIEW_THREE_ID, THIRD_TASK_ID, 3, { status: "waiting" }),
        ],
      });
      fx.extraConversationMessages = [
        message("61", "Use SAML only", 20),
        message("62", "And add OIDC", 30),
      ];
    });

    const threadOf = (tasks: string[]) => {
      fx.threadResponse = () => ({
        visitId: reviewVisitId,
        nodeId: "review",
        runs: tasks.map((id, index) =>
          buildThreadRun({
            taskRunId: id,
            previousTaskRunId: tasks[index - 1] ?? null,
            createdAt: at((index + 1) * 10),
          }),
        ),
      });
    };

    test("the first attempt shows neither steer, nor the live conversation", async () => {
      threadOf([taskId]);
      fx.currentSearchParamsString = "attempt=1&step=review";
      const view = renderDetailView(PERMISSIONS);
      await waitFor(() => {
        expect(view.getByText("SAML only, or SAML and OIDC?")).toBeTruthy();
      });
      expect(view.queryByText("Use SAML only")).toBeNull();
      expect(view.queryByText("And add OIDC")).toBeNull();
      expect(view.queryByLabelText("Message Review")).toBeNull();
      await flushAsyncWork();
    });

    test("the second attempt shows only its own steer", async () => {
      threadOf([taskId, followUpTaskId]);
      fx.currentSearchParamsString = "attempt=2&step=review";
      const view = renderDetailView(PERMISSIONS);
      await waitFor(() => {
        expect(view.getByText("Use SAML only")).toBeTruthy();
      });
      expect(view.queryByText("And add OIDC")).toBeNull();
      await flushAsyncWork();
    });

    test("the latest shows it all, with a reply box and the replaced runs' timings", async () => {
      threadOf([taskId, followUpTaskId, THIRD_TASK_ID]);
      fx.currentSearchParamsString = "step=review&run=1";
      const view = renderDetailView(PERMISSIONS);
      await waitFor(() => {
        expect(view.getByText("And add OIDC")).toBeTruthy();
      });
      expect(view.getByText("Use SAML only")).toBeTruthy();
      expect(view.getByLabelText("Message Review")).toBeTruthy();
      expect(view.getByTestId("run-step-bar").textContent).toContain("5s");
      await flushAsyncWork();
    });

    test("switching away and back on the same page follows the URL", async () => {
      threadOf([taskId]);
      fx.currentSearchParamsString = "attempt=1&step=review";
      const view = renderDetailView(PERMISSIONS);
      await waitFor(() => {
        expect(attemptButtons(view, "Attempt #1")).toHaveLength(2);
      });
      fx.currentSearchParamsString = "step=review";
      rerenderDetailView(view, PERMISSIONS);
      await waitFor(() => {
        expect(attemptButtons(view, "Latest attempt #3")).toHaveLength(2);
      });
      await flushAsyncWork();
    });
  });
});
