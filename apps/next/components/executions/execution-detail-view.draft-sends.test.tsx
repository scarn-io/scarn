import { beforeEach, describe, expect, test } from "bun:test";
import {
  parseUuidV7,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  conversationId,
  createConversationMock,
  executionId,
  followUpTaskId,
  fx,
  postConversationMessageMock,
  postMessageMock,
  reviewVisitId,
  taskId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  act,
  fireEvent,
  flushAsyncWork,
  openStepRerun,
  type render,
  renderDetailView,
  rerenderDetailView,
  setUpDetailViewTests,
  startAttempt,
  waitFor,
} from "./execution-detail-view-fixtures-dom";
import {
  buildRunAttempt,
  buildRunExecution,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

type View = ReturnType<typeof render>;
type Response = { data: unknown; error: unknown };

const REVIEW_TWO_ID = "019e9a92-b432-73e8-9341-3519156fa752";
const PERMISSIONS = [...WRITER, "comments:write"];
const STEER = "Message to this step";
const ASK = "Your question about this step";
const REPLY = "Message Review";
const REFUSED: Response = {
  data: null,
  error: { value: { status: 409, detail: "Not now" } },
};

const reviewedTwice = (
  latest: "succeeded" | "waiting",
): PipelineExecutionContract =>
  buildRunExecution({
    id: executionId,
    runStatus: latest,
    status: latest,
    attemptNumber: 2,
    attempts: [
      buildRunAttempt({ number: 1, status: "succeeded" }),
      buildRunAttempt({
        number: 2,
        status: latest,
        startedAt: "2026-06-05T12:01:00.000Z",
      }),
    ],
    visits: [
      buildVisit({
        id: reviewVisitId,
        nodeId: "review",
        status: "superseded",
        supersededInAttempt: 2,
        statusBeforeSuperseded: "succeeded",
        tasks: [buildVisitTask({ taskId, status: "succeeded" })],
      }),
      buildVisit({
        id: REVIEW_TWO_ID,
        nodeId: "review",
        attemptNumber: 2,
        status: latest,
        createdAt: "2026-06-05T12:01:01.000Z",
        tasks: [
          buildVisitTask({
            taskId: followUpTaskId,
            status: latest === "waiting" ? "yielded" : "succeeded",
          }),
        ],
        ...(latest === "waiting"
          ? { conversationId: parseUuidV7(conversationId) }
          : {}),
      }),
    ],
  });

const input = (view: View, label: string) =>
  view.getByLabelText(label) as HTMLTextAreaElement;

const press = async (view: View, name: string) => {
  fireEvent.click(await waitFor(() => view.getByRole("button", { name })));
};

const write = async (view: View, label: string, text: string) => {
  const field = await waitFor(() => input(view, label));
  fireEvent.change(field, { target: { value: text } });
};

const show = async (view: View, search: string) => {
  fx.currentSearchParamsString = search;
  rerenderDetailView(view, PERMISSIONS);
  await flushAsyncWork();
};
const openLogs = async (view: View) => {
  await show(view, "step=review&view=logs");
  expect(view.queryByRole("textbox", { name: STEER })).toBeNull();
};
const openEarlierAttempt = async (view: View) => {
  await show(view, "attempt=1&step=review");
  await waitFor(() => view.getByText(/Earlier attempts are read-only/));
};
const comeBack = (view: View) => show(view, "step=review");

/** Holds the next request until the test answers it. */
const holdNext = (request: {
  mockImplementationOnce: (answer: () => Promise<never>) => unknown;
}) => {
  let answer: (response: Response) => void = () => {};
  request.mockImplementationOnce(
    () =>
      new Promise<never>((resolve) => {
        answer = resolve as unknown as (response: Response) => void;
      }),
  );
  return async (response: Response) => {
    await act(async () => {
      answer(response);
      await Promise.resolve();
    });
    await flushAsyncWork();
  };
};

describe("ExecutionDetailView sending drafts", () => {
  setUpDetailViewTests();

  beforeEach(() => {
    fx.currentExecution = reviewedTwice("succeeded");
    fx.currentSearchParamsString = "step=review";
  });

  test("a question still being sent can't be sent again after leaving and returning", async () => {
    const answer = holdNext(createConversationMock);
    const view = renderDetailView(PERMISSIONS);
    await press(view, "Ask a question about this");
    await write(view, ASK, "Why skip the tests?");
    await press(view, "Ask");
    expect(createConversationMock).toHaveBeenCalledTimes(1);

    await openLogs(view);
    await comeBack(view);
    expect(input(view, ASK).disabled).toBe(true);
    for (const name of ["Ask", "Cancel"]) {
      expect(view.getByRole("button", { name }).hasAttribute("disabled")).toBe(
        true,
      );
    }
    fireEvent.keyDown(input(view, ASK), { key: "Enter" });
    fireEvent.keyDown(input(view, ASK), { key: "Escape" });
    expect(createConversationMock).toHaveBeenCalledTimes(1);

    await answer(REFUSED);
    expect(view.getByText("Not now")).toBeTruthy();
    expect(input(view, ASK).value).toBe("Why skip the tests?");
  });

  test("a steering message refused while the viewer was away says why until it is edited", async () => {
    const answer = holdNext(postMessageMock);
    const view = renderDetailView(PERMISSIONS);
    await press(view, "Retry with steering");
    await write(view, STEER, "Use the v2 API");
    await press(view, "Send & re-run from here");

    await openLogs(view);
    await answer(REFUSED);
    await comeBack(view);
    expect(view.getByText("Not now")).toBeTruthy();
    expect(input(view, STEER).value).toBe("Use the v2 API");

    await write(view, STEER, "Use the v3 API");
    expect(view.queryByText("Not now")).toBeNull();
  });

  describe("a reply", () => {
    const sendReply = async () => {
      fx.currentExecution = reviewedTwice("waiting");
      const answer = holdNext(postConversationMessageMock);
      const view = renderDetailView(PERMISSIONS);
      await write(view, REPLY, "Both, please");
      await press(view, "Send reply");
      return { view, answer };
    };

    test("that failed shows once, and is back in the box after leaving", async () => {
      const { view, answer } = await sendReply();
      await answer(REFUSED);
      expect(view.getByTestId("conversation-local-message")).toBeTruthy();
      expect(input(view, REPLY).value).toBe("");

      await openEarlierAttempt(view);
      await comeBack(view);
      await waitFor(() => {
        expect(input(view, REPLY).value).toBe("Both, please");
      });
      expect(view.queryByTestId("conversation-local-message")).toBeNull();
      expect(view.getByText("Not now")).toBeTruthy();
    });

    test("that was delivered by a retry doesn't come back", async () => {
      const { view, answer } = await sendReply();
      await answer(REFUSED);
      postConversationMessageMock.mockImplementationOnce(() =>
        Promise.resolve({ data: null, error: null } as never),
      );
      await press(view, "Not sent · Tap to retry");
      await flushAsyncWork();
      expect(view.queryByTestId("conversation-local-message")).toBeNull();

      await openEarlierAttempt(view);
      await comeBack(view);
      const field = await waitFor(() => input(view, REPLY));
      expect(field.value).toBe("");
    });

    test("that fails after the viewer left is back in the box", async () => {
      const { view, answer } = await sendReply();
      await openEarlierAttempt(view);
      await answer(REFUSED);
      await comeBack(view);
      await waitFor(() => {
        expect(input(view, REPLY).value).toBe("Both, please");
      });
      expect(view.getByText("Not now")).toBeTruthy();
    });

    test("that fails once the viewer is back joins what they wrote since", async () => {
      const { view, answer } = await sendReply();
      await openEarlierAttempt(view);
      await comeBack(view);
      await write(view, REPLY, "And OIDC");
      await answer(REFUSED);
      expect(input(view, REPLY).value).toBe("Both, please\n\nAnd OIDC");
    });

    test("that succeeds after the viewer left doesn't come back", async () => {
      const { view, answer } = await sendReply();
      await openEarlierAttempt(view);
      await answer({ data: null, error: null });
      await comeBack(view);
      const field = await waitFor(() => input(view, REPLY));
      expect(field.value).toBe("");
    });
  });

  test("returning to an open draft leaves the focus alone", async () => {
    const view = renderDetailView(PERMISSIONS);
    await press(view, "Retry with steering");
    expect(document.activeElement).toBe(input(view, STEER));
    await write(view, STEER, "Use the v2 API");

    await openLogs(view);
    await comeBack(view);
    expect(input(view, STEER).value).toBe("Use the v2 API");
    expect(document.activeElement).not.toBe(input(view, STEER));
  });

  test("a started re-run moves the focus to the run, not out of the page", async () => {
    const view = renderDetailView(PERMISSIONS);
    await openStepRerun(view);
    startAttempt(view, 3);
    await waitFor(() => {
      expect(view.queryByRole("dialog")).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement).toBe(view.getByTestId("run-page-scroll"));
    });
    await flushAsyncWork();
  });
});
