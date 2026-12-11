import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import {
  buildTask,
  cleanup,
  conversationId,
  fireEvent,
  projectId,
  renderInbox,
  resetInboxState,
  state,
  summary,
  waitFor,
  within,
  workItemId,
} from "./project-inbox-test-support";

describe("ProjectInbox", () => {
  beforeEach(() => {
    resetInboxState();
  });

  afterEach(() => {
    cleanup();
  });

  test("empty: says nothing waits on you, hides the stopped section, keeps notifications", async () => {
    const view = await renderInbox();

    expect(await view.findByText("Nothing is waiting on you")).toBeTruthy();
    expect(view.queryByText("Agent work that stopped")).toBeNull();
    expect(view.queryByText("Work items waiting on you")).toBeNull();
    expect(view.getByText("Other notifications")).toBeTruthy();
    expect(view.queryByText(/waiting on other people/)).toBeNull();
    expect(
      state.taskQueries.some((query) => query["waitingOnMe"] === true),
    ).toBe(true);
    expect(
      state.taskQueries.some(
        (query) =>
          query["status"] === "failed" && query["startedByMe"] === true,
      ),
    ).toBe(true);
  });

  test("a waiting agent shows its last message, links to its conversation sheet and replies to its conversation", async () => {
    state.waitingTasks = [
      buildTask({
        status: "waiting_for_person",
        waitingOnYou: true,
        conversationId,
        latest: { kind: "message", text: "Which database should I use?" },
      }),
    ];
    const view = await renderInbox();

    expect(await view.findByText("Which database should I use?")).toBeTruthy();
    expect(
      view.getByRole("link", { name: "Open GH-12" }).getAttribute("href"),
    ).toBe(
      `/alice/demo/work-items/${workItemId}?conversation=${conversationId}`,
    );

    fireEvent.change(view.getByLabelText("Reply to Implement…"), {
      target: { value: " Postgres " },
    });
    fireEvent.click(view.getByRole("button", { name: "Reply" }));

    await waitFor(() => {
      expect(state.posts).toEqual([
        {
          path: `conversations/${conversationId}/messages`,
          body: { body: "Postgres" },
        },
      ]);
    });
  });

  test("a waiting agent without a conversation links to the agents panel", async () => {
    state.waitingTasks = [
      buildTask({
        status: "waiting_for_person",
        waitingOnYou: true,
        latest: { kind: "message", text: "Which database should I use?" },
      }),
    ];
    const view = await renderInbox();

    expect(await view.findByText("Which database should I use?")).toBeTruthy();
    expect(
      view.getByRole("link", { name: "Open GH-12" }).getAttribute("href"),
    ).toBe(`/alice/demo/work-items/${workItemId}#agents`);
    expect(view.queryByLabelText("Reply to Implement…")).toBeNull();
  });

  test("a work item waiting on you shows its title, labels, parent and age, linking to the item", async () => {
    const parentId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa950");
    state.workItems = [
      {
        id: workItemId,
        platformKey: "manual-1",
        title: "Sign up for Stripe",
        labels: ["wayfinder:task"],
        parent: { id: parentId, title: "Take payments" },
        waitingSince: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        waitingOn: [],
      },
    ];
    const view = await renderInbox();

    const section = await view.findByRole("region", {
      name: "Work items waiting on you",
    });
    const row = within(section).getByTestId("inbox-work-item-row");
    expect(
      within(row)
        .getByRole("link", { name: "Sign up for Stripe" })
        .getAttribute("href"),
    ).toBe(`/alice/demo/work-items/${workItemId}`);
    expect(within(row).getByText("wayfinder:task")).toBeTruthy();
    expect(
      within(row)
        .getByRole("link", { name: "Take payments" })
        .getAttribute("href"),
    ).toBe(`/alice/demo/work-items/${parentId}`);
    expect(within(row).getByText(/ready 2 hours ago/)).toBeTruthy();
  });

  test("a failed Task shows its error and links to the item's Tasks tab", async () => {
    state.failedTasks = [
      buildTask({
        status: "failed",
        latest: { kind: "error", text: "Worker crashed" },
      }),
    ];
    const view = await renderInbox();

    expect(await view.findByText("Agent work that stopped")).toBeTruthy();
    expect(view.getByText("Worker crashed")).toBeTruthy();
    expect(
      view.getByRole("link", { name: "Open GH-12" }).getAttribute("href"),
    ).toBe(`/alice/demo/work-items/${workItemId}?tab=tasks`);
  });

  test("a waiting Task with no work item shows its question as the title and opens its Task page", async () => {
    state.waitingTasks = [
      buildTask({
        status: "waiting_for_person",
        waitingOnYou: true,
        conversationId,
        workItem: null,
        repoConversation: {
          id: conversationId,
          title: "How does checkout work?",
        },
        source: { kind: "prompt", promptPreview: "You answer questions" },
        latest: { kind: "message", text: "Through the cart service." },
      }),
    ];
    const view = await renderInbox();

    expect(await view.findByText("Through the cart service.")).toBeTruthy();
    expect(view.getByText("How does checkout work?")).toBeTruthy();
    expect(view.getByRole("link", { name: "Open" }).getAttribute("href")).toBe(
      `/alice/demo/runs/tasks/019e9a92-b432-73e8-9341-3519156fa801`,
    );
    expect(view.queryByRole("link", { name: /Open GH/ })).toBeNull();
  });

  test("a failed Task with no work item opens its Task page", async () => {
    state.failedTasks = [
      buildTask({
        status: "failed",
        conversationId,
        workItem: null,
        repoConversation: { id: conversationId, title: "Where is auth?" },
        latest: { kind: "error", text: "Worker crashed" },
      }),
    ];
    const view = await renderInbox();

    expect(await view.findByText("Where is auth?")).toBeTruthy();
    expect(view.getByRole("link", { name: "Open" }).getAttribute("href")).toBe(
      `/alice/demo/runs/tasks/019e9a92-b432-73e8-9341-3519156fa801`,
    );
  });

  test("the Tasks it lists leave out ended chats", async () => {
    await renderInbox();

    await waitFor(() => {
      expect(state.taskQueries.length).toBeGreaterThanOrEqual(2);
    });
    expect(
      state.taskQueries.every((query) => query["excludeEndedChats"] === true),
    ).toBe(true);
  });

  test("the footnote links to the Tasks tab's Needs attention preset", async () => {
    state.summary = summary({ waitingOnOthers: 2 });
    const view = await renderInbox();

    const link = await view.findByRole("link", {
      name: "2 agents are waiting on other people",
    });
    expect(link.getAttribute("href")).toBe("/alice/demo/runs?status=needs-you");
  });

  test("a repo conversation notification links to its Task", async () => {
    state.notifications = [
      {
        id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa960"),
        projectId,
        workItemId: null,
        pipelineExecutionId: null,
        taskId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa961"),
        agentSessionId: null,
        recipientUserId: null,
        kind: "result_ready",
        audience: "specific_users",
        title: "Repo conversation answer ready",
        body: "Open the conversation to read the answer.",
        priority: "normal",
        source: "system",
        status: "delivered",
        payloadJson: { conversationId },
        createdAt: "2026-10-01T12:00:00.000Z",
        updatedAt: "2026-10-01T12:00:00.000Z",
      },
    ];
    const view = await renderInbox();

    expect(
      await view.findByText("Repo conversation answer ready"),
    ).toBeTruthy();
    expect(view.getByRole("link", { name: "Task" }).getAttribute("href")).toBe(
      `/alice/demo/conversations/${conversationId}`,
    );
  });
});
