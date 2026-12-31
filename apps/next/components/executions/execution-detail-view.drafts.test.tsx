import { beforeEach, describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  conversationId,
  executionId,
  followUpTaskId,
  fx,
  postMessageMock,
  reviewVisitId,
  taskId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  conversationLines,
  fireEvent,
  flushAsyncWork,
  openStepRerun,
  quoteAgentText,
  type render,
  renderDetailView,
  rerenderDetailView,
  setUpDetailViewTests,
  startAttempt,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

type View = ReturnType<typeof render>;

const REVIEW_TWO_ID = "019e9a92-b432-73e8-9341-3519156fa752";
const REVIEW_THREE_ID = "019e9a92-b432-73e8-9341-3519156fa753";
const PERMISSIONS = [...WRITER, "comments:write"];
const DRAFT = "Use the v2 API";

const replacedIn = (attempt: number) => ({
  status: "superseded" as const,
  supersededInAttempt: attempt,
  statusBeforeSuperseded: "succeeded" as const,
});

/** `review` ran once per attempt; the last visit is in `latest`'s state. */
const reviewedRun = (
  visitIds: string[],
  latest: "succeeded" | "active" | "waiting" = "succeeded",
): PipelineExecutionContract =>
  buildRunExecution({
    id: executionId,
    runStatus: latest,
    status: latest === "active" ? "running" : latest,
    attemptNumber: visitIds.length,
    attempts: visitIds.map((_, index) =>
      buildRunAttempt({
        number: index + 1,
        startedAt: `2026-06-05T12:0${String(index)}:00.000Z`,
        status: index + 1 === visitIds.length ? latest : "succeeded",
      }),
    ),
    visits: visitIds.map((id, index) => {
      const isLatest = index + 1 === visitIds.length;
      const taskStatus =
        !isLatest || latest === "succeeded"
          ? "succeeded"
          : latest === "active"
            ? "running"
            : "yielded";
      return buildVisit({
        id,
        nodeId: "review",
        attemptNumber: index + 1,
        createdAt: `2026-06-05T12:0${String(index)}:01.000Z`,
        tasks: [
          buildVisitTask({
            taskId: isLatest ? followUpTaskId : taskId,
            status: taskStatus,
          }),
        ],
        ...(isLatest ? { status: latest } : replacedIn(index + 2)),
        ...(isLatest && latest === "waiting"
          ? { conversationId: parseUuidV7(conversationId) }
          : {}),
      });
    }),
  });

const input = (view: View, label = "Message to this step") =>
  view.getByLabelText(label) as HTMLTextAreaElement;

const press = async (view: View, name: string | RegExp) => {
  fireEvent.click(await waitFor(() => view.getByRole("button", { name })));
};

const writeMessage = async (view: View, text = DRAFT) => {
  await press(view, "Retry with steering");
  fireEvent.change(input(view), { target: { value: text } });
};

const goTo = async (view: View, search: string, picker: string) => {
  fx.currentSearchParamsString = search;
  rerenderDetailView(view, PERMISSIONS);
  await waitFor(() => {
    expect(
      view.getAllByRole("button", { name: new RegExp(`^${picker}, `) }),
    ).toHaveLength(2);
  });
  await flushAsyncWork();
};

const visitEarlierAttemptAndReturn = async (view: View) => {
  await goTo(view, "attempt=1&step=review", "Attempt #1");
  expect(view.queryByRole("textbox")).toBeNull();
  await goTo(view, "step=review", "Latest attempt #2");
};

describe("ExecutionDetailView unsent drafts", () => {
  setUpDetailViewTests();

  beforeEach(() => {
    fx.currentExecution = reviewedRun([reviewVisitId, REVIEW_TWO_ID]);
    fx.currentSearchParamsString = "step=review";
  });

  describe("on returning from an earlier attempt", () => {
    test("the steering composer is open with its text and quote", async () => {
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
      const view = renderDetailView(PERMISSIONS);
      await waitFor(() =>
        view.getByRole("button", { name: "Retry with steering" }),
      );
      await quoteAgentText(view, "The v1 client is deprecated.", 4, 13);
      fireEvent.change(input(view), { target: { value: DRAFT } });

      await visitEarlierAttemptAndReturn(view);

      await waitFor(() => {
        expect(input(view).value).toBe(DRAFT);
      });
      expect(view.getByTestId("composer-quote").textContent).toBe("v1 client");
    });

    test("a cancelled message is gone", async () => {
      const view = renderDetailView(PERMISSIONS);
      await writeMessage(view);
      await press(view, "Cancel");

      await visitEarlierAttemptAndReturn(view);

      await press(view, "Retry with steering");
      expect(input(view).value).toBe("");
    });

    test("a refused message is kept", async () => {
      fx.messageResponse = () => ({
        data: null,
        error: { value: { status: 422, detail: "Not now" } },
      });
      const view = renderDetailView(PERMISSIONS);
      await writeMessage(view);
      await press(view, "Send & re-run from here");
      await waitFor(() => view.getByText("Not now"));

      await visitEarlierAttemptAndReturn(view);

      await waitFor(() => {
        expect(input(view).value).toBe(DRAFT);
      });
    });

    test("a message sent while the viewer was away is gone", async () => {
      let respond = () => {};
      postMessageMock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            respond = () => {
              resolve(fx.messageResponse());
            };
          }),
      );
      const view = renderDetailView(PERMISSIONS);
      await writeMessage(view);
      await press(view, "Send & re-run from here");
      await goTo(view, "attempt=1&step=review", "Attempt #1");
      respond();
      await flushAsyncWork();
      await goTo(view, "step=review", "Latest attempt #2");

      await press(view, "Retry with steering");
      expect(input(view).value).toBe("");
    });

    test("the Ask composer is open with its question", async () => {
      const view = renderDetailView(PERMISSIONS);
      await press(view, "Ask a question about this");
      fireEvent.change(input(view, "Your question about this step"), {
        target: { value: "Why skip the tests?" },
      });

      await visitEarlierAttemptAndReturn(view);

      await waitFor(() => {
        expect(input(view, "Your question about this step").value).toBe(
          "Why skip the tests?",
        );
      });
    });

    test("the reply box has its text", async () => {
      fx.currentExecution = reviewedRun(
        [reviewVisitId, REVIEW_TWO_ID],
        "waiting",
      );
      const view = renderDetailView(PERMISSIONS);
      await waitFor(() => input(view, "Message Review"));
      fireEvent.change(input(view, "Message Review"), {
        target: { value: "Both, please" },
      });

      await visitEarlierAttemptAndReturn(view);

      await waitFor(() => {
        expect(input(view, "Message Review").value).toBe("Both, please");
      });
    });
  });

  test("text typed under a quote stays when the quote is removed", async () => {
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
    const view = renderDetailView(PERMISSIONS);
    await waitFor(() =>
      view.getByRole("button", { name: "Retry with steering" }),
    );
    await quoteAgentText(view, "The v1 client is deprecated.", 4, 13);
    fireEvent.change(input(view), { target: { value: DRAFT } });
    await press(view, "Remove quote");
    expect(input(view).value).toBe(DRAFT);
    await flushAsyncWork();
  });

  describe("when a new attempt replaces the visit", () => {
    const writeThenRerun = async (latest: "succeeded" | "active") => {
      fx.rerunResponse = () => {
        fx.currentExecution = reviewedRun(
          [reviewVisitId, REVIEW_TWO_ID, REVIEW_THREE_ID],
          latest,
        );
        return { data: fx.currentExecution, error: null };
      };
      const view = renderDetailView(PERMISSIONS);
      await writeMessage(view);
      await openStepRerun(view);
      startAttempt(view, 3);
      const notice = await waitFor(() => view.getByTestId("replaced-draft"));
      await waitFor(() => {
        expect(view.queryByRole("dialog")).toBeNull();
      });
      return { view, notice: within(notice) };
    };

    test("the text is offered on the new visit, and sent there once taken up", async () => {
      const { view, notice } = await writeThenRerun("succeeded");
      expect(notice.getByText(DRAFT)).toBeTruthy();
      expect(notice.getByText(/Unsent message from attempt #2/)).toBeTruthy();
      expect(view.queryByDisplayValue(DRAFT)).toBeNull();
      await waitFor(() =>
        view.getByRole("button", { name: "Retry with steering" }),
      );
      expect(view.queryByLabelText("Message to this step")).toBeNull();

      await press(view, /^Continue writing/);
      await waitFor(() => {
        expect(input(view).value).toBe(DRAFT);
      });
      expect(view.queryByTestId("replaced-draft")).toBeNull();
      expect(postMessageMock).not.toHaveBeenCalled();

      await waitFor(() => {
        expect(input(view).disabled).toBe(false);
      });
      await press(view, "Send & re-run from here");
      await waitFor(() => {
        expect(fx.messageVisitId).toBe(REVIEW_THREE_ID);
      });
      expect(fx.messageBody).toEqual({ body: DRAFT });
      await flushAsyncWork();
      expect(view.queryByTestId("replaced-draft")).toBeNull();
    });

    test("while the new visit runs the text shows, but can't be taken up yet", async () => {
      const { view, notice } = await writeThenRerun("active");
      expect(notice.getByText(DRAFT)).toBeTruthy();
      expect(
        view.queryByRole("button", { name: /^Continue writing/ }),
      ).toBeNull();
      await flushAsyncWork();
    });

    test("discarding it removes it", async () => {
      const { view } = await writeThenRerun("succeeded");
      await press(view, /^Discard/);
      expect(view.queryByTestId("replaced-draft")).toBeNull();
      await press(view, "Retry with steering");
      expect(input(view).value).toBe("");
      await flushAsyncWork();
    });

    test("the earlier attempt it was written on stays read-only", async () => {
      const { view } = await writeThenRerun("succeeded");
      await goTo(view, "attempt=2&step=review", "Attempt #2");
      expect(view.queryByTestId("replaced-draft")).toBeNull();
      expect(view.queryByRole("textbox")).toBeNull();
    });
  });
});
