import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  cleanup,
  fireEvent,
  questionId,
  renderInbox,
  resetInboxState,
  runId,
  state,
  visitId,
  waitBase,
  waitFor,
} from "./project-inbox-test-support";

/** The inbox's pipeline waits: questions and decisions, with or without a work item. */
describe("ProjectInbox pipeline waits", () => {
  beforeEach(() => {
    resetInboxState();
  });

  afterEach(() => {
    cleanup();
  });

  test("a pipeline question answers through its run", async () => {
    state.waits = [
      {
        ...waitBase,
        kind: "reply",
        questionId,
        commentId: questionId,
        body: "Ship to staging first?",
      },
    ];
    const view = await renderInbox();

    expect(await view.findByText("Ship to staging first?")).toBeTruthy();
    fireEvent.change(view.getByLabelText("Answer the question…"), {
      target: { value: "Yes" },
    });
    fireEvent.click(view.getByRole("button", { name: "Reply" }));

    await waitFor(() => {
      expect(state.posts).toEqual([
        {
          path: `pipeline-executions/${runId}/questions/${questionId}/answer`,
          body: { body: "Yes" },
        },
      ]);
    });
  });

  test("a question on a run with no work item links to the run and answers through it", async () => {
    state.waits = [
      {
        ...waitBase,
        workItem: null,
        kind: "reply",
        questionId,
        commentId: null,
        body: "Which region?",
      },
    ];
    const view = await renderInbox();

    expect(await view.findByText("Which region?")).toBeTruthy();
    expect(
      view.getByRole("link", { name: "Open" }).getAttribute("href"),
    ).toContain(`/runs/${runId}`);
    fireEvent.change(view.getByLabelText("Answer the question…"), {
      target: { value: "eu-west-1" },
    });
    fireEvent.click(view.getByRole("button", { name: "Reply" }));

    await waitFor(() => {
      expect(state.posts).toEqual([
        {
          path: `pipeline-executions/${runId}/questions/${questionId}/answer`,
          body: { body: "eu-west-1" },
        },
      ]);
    });
  });

  test("a decision wait posts the chosen action with its note", async () => {
    state.waits = [
      {
        ...waitBase,
        kind: "decision",
        title: "Approve the release",
        actions: [
          { key: "reject", label: "Reject", body: "required" },
          { key: "approve", label: "Approve", body: "optional" },
        ],
      },
    ];
    const view = await renderInbox();

    expect(await view.findByText("Approve the release")).toBeTruthy();
    expect(
      view.getByRole("button", { name: "Reject" }).hasAttribute("disabled"),
    ).toBe(true);
    fireEvent.change(view.getByLabelText("Decision note"), {
      target: { value: "Looks good" },
    });
    fireEvent.click(view.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(state.posts).toEqual([
        {
          path: `pipeline-executions/${runId}/visits/${visitId}/decision`,
          body: { action: "approve", body: "Looks good" },
        },
      ]);
    });
  });
});
