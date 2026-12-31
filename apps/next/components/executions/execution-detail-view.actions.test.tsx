import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  parseUuidV7,
  type PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import {
  answerMock,
  approveVisitId,
  buildExecution,
  decideMock,
  fx,
  getExecutionMock,
  questionCommentId,
  questionId,
  rerunMock,
  reviewVisitId,
} from "./execution-detail-view-fixtures";
import {
  WRITER,
  fireEvent,
  flushAsyncWork,
  openFullRerun,
  openStepRerun,
  renderDetailView,
  setUpDetailViewTests,
  startAttempt,
  waitFor,
  within,
} from "./execution-detail-view-fixtures-dom";
import { RUN_NOT_SETTLED_REASON } from "./execution-step-action-guards";

describe("ExecutionDetailView", () => {
  setUpDetailViewTests();

  describe("rerun", () => {
    test("Re-run from here, in the step's ⋯ menu, posts to the visit's rerun route once confirmed, and reloads", async () => {
      fx.currentSearchParamsString = "step=review";
      const view = renderDetailView(WRITER);

      await openStepRerun(view);
      expect(
        view.getByRole("heading", { name: "Re-run from Review" }),
      ).toBeTruthy();
      await waitFor(() => {
        expect(getExecutionMock).toHaveBeenCalledTimes(2);
      });
      expect(rerunMock).not.toHaveBeenCalled();
      startAttempt(view, 2);

      await waitFor(() => {
        expect(rerunMock).toHaveBeenCalledTimes(1);
      });
      expect(fx.rerunVisitIds).toEqual([reviewVisitId]);
      await waitFor(() => {
        expect(getExecutionMock).toHaveBeenCalledTimes(3);
      });
      expect(view.queryByRole("dialog")).toBeNull();
      await flushAsyncWork();
    });

    test("keeps the page rendered (no loading spinner) while reloading after a rerun", async () => {
      fx.currentSearchParamsString = "step=review";
      const view = renderDetailView(WRITER);

      await openStepRerun(view);
      await waitFor(() => {
        expect(getExecutionMock).toHaveBeenCalledTimes(2);
      });
      getExecutionMock.mockImplementationOnce(() => new Promise(() => {}));
      startAttempt(view, 2);

      await waitFor(() => {
        expect(getExecutionMock).toHaveBeenCalledTimes(3);
      });
      await flushAsyncWork();

      expect(view.queryByRole("progressbar")).toBeNull();
      expect(view.getAllByText("Review").length).toBeGreaterThan(0);
    });

    test("a cancelled run can be re-run from a step outside any lane", async () => {
      fx.currentExecution = buildExecution("cancelled");
      fx.currentSearchParamsString = "step=review";
      const view = renderDetailView(WRITER);

      await openStepRerun(view);
      startAttempt(view, 2);

      await waitFor(() => {
        expect(fx.rerunVisitIds).toEqual([reviewVisitId]);
      });
      await flushAsyncWork();
    });

    test("a run that hasn't settled shows both reruns disabled with the reason", async () => {
      fx.currentExecution = buildExecution("waiting");
      fx.currentSearchParamsString = "step=review";
      const view = renderDetailView(WRITER);

      const fromStart = await waitFor(() =>
        within(
          view.getByRole("group", { name: RUN_NOT_SETTLED_REASON }),
        ).getByRole("button", { name: "Re-run all steps" }),
      );
      expect(fromStart.hasAttribute("disabled")).toBe(true);
      fireEvent.click(fromStart);
      fireEvent.click(view.getByRole("button", { name: "Step actions" }));
      const fromStep = within(document.body).getByRole("menuitem", {
        name: /^Re-run from here/,
      });
      expect(fromStep.getAttribute("aria-disabled")).toBe("true");
      expect(within(fromStep).getByText(RUN_NOT_SETTLED_REASON)).toBeTruthy();
      await flushAsyncWork();
      expect(view.queryByRole("dialog")).toBeNull();
      expect(rerunMock).not.toHaveBeenCalled();
    });

    test("Re-run all steps reruns a settled run's first visit once confirmed", async () => {
      fx.currentSearchParamsString = "step=approve";
      const view = renderDetailView(WRITER);

      await openFullRerun(view);
      expect(
        view.getByRole("heading", { name: "Re-run all steps" }),
      ).toBeTruthy();
      expect(rerunMock).not.toHaveBeenCalled();
      startAttempt(view, 2);

      await waitFor(() => {
        expect(fx.rerunVisitIds).toEqual([reviewVisitId]);
      });
      await flushAsyncWork();
    });

    test("is hidden without executions:write", async () => {
      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getAllByText("Review").length).toBeGreaterThan(0);
      });
      fireEvent.click(view.getByRole("button", { name: "Step actions" }));
      const menu = await within(document.body).findByRole("menu");
      expect(
        within(menu).queryByRole("menuitem", { name: "Re-run from here" }),
      ).toBeNull();
      await flushAsyncWork();
    });
  });

  describe("decision", () => {
    const actions = [
      { key: "approve", label: "Approve", body: "optional" as const },
      { key: "revise", label: "Request changes", body: "required" as const },
      { key: "reject", label: "Reject", body: "optional" as const },
    ];
    const buildDecisionWait = (
      resolved: { action: string; body: string | null } | null,
    ): PipelineExecutionContract => {
      const base = buildExecution(resolved ? "succeeded" : "waiting");
      return {
        ...base,
        visits: base.visits.map((visit) =>
          visit.id === approveVisitId
            ? {
                ...visit,
                waitFor: "decision" as const,
                actions,
                input: { plan: "Bump the timeout to 30s" },
                result: resolved,
              }
            : visit,
        ),
      };
    };

    beforeEach(() => {
      fx.currentExecution = buildDecisionWait(null);
      fx.currentSearchParamsString = "step=approve";
    });

    test("shows one button per action, in order, with its label", async () => {
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByText("Waiting for a decision")).toBeTruthy();
      });
      const names = actions.map((action) => `${action.label} → done`);
      const buttons = view
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
        .filter((name) => name !== null && names.includes(name));
      expect(buttons).toEqual(names);
      expect(
        view.getByLabelText("Add a note (needed to Request changes)"),
      ).toBeTruthy();
      await flushAsyncWork();
    });

    test("shows the wait's input", async () => {
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByText("Waiting for a decision")).toBeTruthy();
      });
      expect(
        within(view.getByTestId("decision-input")).getByText(
          /Bump the timeout to 30s/,
        ),
      ).toBeTruthy();
      await flushAsyncWork();
    });

    test("a required-body action is disabled until there are notes", async () => {
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(
          view.getByRole("button", { name: /^Request changes/ }),
        ).toBeTruthy();
      });
      const revise = view.getByRole("button", { name: /^Request changes/ });
      expect(revise.hasAttribute("disabled")).toBe(true);
      expect(
        view.getByRole("button", { name: /^Approve/ }).hasAttribute("disabled"),
      ).toBe(false);

      const notes = view.getByLabelText(
        "Add a note (needed to Request changes)",
      );
      fireEvent.change(notes, { target: { value: "   " } });
      expect(revise.hasAttribute("disabled")).toBe(true);
      fireEvent.change(notes, { target: { value: "Handle retries" } });
      expect(revise.hasAttribute("disabled")).toBe(false);
      await flushAsyncWork();
    });

    test("clicking an action posts { action, body } to the visit's decision route", async () => {
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByText("Waiting for a decision")).toBeTruthy();
      });
      fireEvent.change(
        view.getByLabelText("Add a note (needed to Request changes)"),
        { target: { value: "  Handle retries  " } },
      );
      fireEvent.click(view.getByRole("button", { name: /^Request changes/ }));

      await waitFor(() => {
        expect(decideMock).toHaveBeenCalledTimes(1);
      });
      expect(fx.decideCalls).toEqual([
        {
          visitId: approveVisitId,
          body: { action: "revise", body: "Handle retries" },
        },
      ]);
      await flushAsyncWork();
    });

    test("an optional action without notes posts only the action", async () => {
      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByRole("button", { name: /^Reject/ })).toBeTruthy();
      });
      fireEvent.click(view.getByRole("button", { name: /^Reject/ }));

      await waitFor(() => {
        expect(decideMock).toHaveBeenCalledTimes(1);
      });
      expect(fx.decideCalls[0]?.body).toEqual({ action: "reject" });
      await flushAsyncWork();
    });

    test("a recorded decision is confirmed and tells the inbox", async () => {
      const inboxChanged = mock(() => {});
      window.addEventListener("scarn:inbox-changed", inboxChanged);
      try {
        const view = renderDetailView(WRITER);

        await waitFor(() => {
          expect(view.getByRole("button", { name: /^Approve/ })).toBeTruthy();
        });
        fireEvent.click(view.getByRole("button", { name: /^Approve/ }));

        await waitFor(() => {
          expect(
            view.getByText("Approve — the run goes on to done"),
          ).toBeTruthy();
        });
        expect(inboxChanged).toHaveBeenCalledTimes(1);
        await flushAsyncWork();
      } finally {
        window.removeEventListener("scarn:inbox-changed", inboxChanged);
      }
    });

    test("an answer posts to the question's answer route", async () => {
      fx.currentExecution = {
        ...fx.currentExecution,
        visits: fx.currentExecution.visits.map((visit) =>
          visit.id === approveVisitId
            ? {
                ...visit,
                waitFor: "reply" as const,
                actions: null,
                questions: [
                  {
                    questionId: parseUuidV7(questionId),
                    commentId: parseUuidV7(questionCommentId),
                    body: "Which browser was it?",
                    answerBody: null,
                    status: "open" as const,
                  },
                ],
              }
            : visit,
        ),
      };
      const view = renderDetailView([...WRITER, "comments:write"]);

      await waitFor(() => {
        expect(view.getByText("Which browser was it?")).toBeTruthy();
      });
      fireEvent.change(
        view.getByLabelText(
          "Answer here, or leave it for a reply on the work item",
        ),
        { target: { value: "Firefox" } },
      );
      fireEvent.click(view.getByRole("button", { name: "Send answer" }));

      await waitFor(() => {
        expect(answerMock).toHaveBeenCalledTimes(1);
      });
      expect(fx.answerCalls).toEqual([
        { questionId, body: { body: "Firefox" } },
      ]);
      await flushAsyncWork();
    });

    test("without executions:write the panel shows no buttons", async () => {
      const view = renderDetailView();

      await waitFor(() => {
        expect(view.getByText("Waiting for a decision")).toBeTruthy();
      });
      for (const action of actions) {
        expect(
          view.queryByRole("button", { name: new RegExp(`^${action.label}`) }),
        ).toBeNull();
      }
      expect(view.getByText(/permission to decide/)).toBeTruthy();
      expect(view.getByText(/Bump the timeout to 30s/)).toBeTruthy();
      await flushAsyncWork();
    });

    test("a resolved decision shows the action's label and body", async () => {
      fx.currentExecution = buildDecisionWait({
        action: "revise",
        body: "Handle retries",
      });

      const view = renderDetailView(WRITER);

      await waitFor(() => {
        expect(view.getByText("Request changes")).toBeTruthy();
      });
      expect(view.getByText("Handle retries")).toBeTruthy();
      expect(
        view.queryByRole("button", { name: /^Request changes/ }),
      ).toBeNull();
      await flushAsyncWork();
    });
  });
});
