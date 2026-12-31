/**
 * One conversation's transcript on the Task page: the first Task's runs, a
 * follow-up's and a steer's, each later Task opening with its divider, the
 * steer's message in the "Steering" bubble, and the controls acting on the
 * latest Task.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  parseUuidV7,
  type ConversationContract,
  type ConversationMessageContract,
  type ConversationTaskContract,
  type TaskRunSummaryContract,
} from "@scarn/api/frontend-contracts";
import {
  api,
  buildTask,
  buildTaskRun,
  projectId,
  resetApi,
  withProjectRoute,
} from "./tasks-test-support";

const firstId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa801");
const followUpId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa802");
const steerId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa803");
const conversationId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa920");
const pipelineRunId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa930");
const visitId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa940");
const steeredVisitId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa941");

const at = (minute: number) =>
  `2026-10-01T12:${String(minute).padStart(2, "0")}:00.000Z`;

const run = (
  id: string,
  taskId: string,
  minute: number,
  status: TaskRunSummaryContract["status"],
) =>
  buildTaskRun({
    id: parseUuidV7(id),
    taskId: parseUuidV7(taskId),
    status,
    createdAt: at(minute),
    startedAt: at(minute),
  });

const runsByTask: Record<string, TaskRunSummaryContract[]> = {
  [firstId]: [
    run("019e9a92-b432-73e8-9341-3519156fa811", firstId, 0, "succeeded"),
  ],
  [followUpId]: [
    run("019e9a92-b432-73e8-9341-3519156fa812", followUpId, 10, "failed"),
  ],
  [steerId]: [
    run("019e9a92-b432-73e8-9341-3519156fa813", steerId, 20, "running"),
  ],
};

const message = (
  id: string,
  minute: number,
  body: string,
  kind: ConversationMessageContract["kind"] = "reply",
): ConversationMessageContract => ({
  id: parseUuidV7(id),
  authorKind: "person",
  authorName: "alice",
  taskRunId: null,
  kind,
  quoteText: null,
  body,
  createdAt: at(minute),
});

const conversationTask = (
  id: string,
  origin: ConversationTaskContract["origin"],
  status: ConversationTaskContract["status"],
  minute: number,
  taskVisitId: string | null,
): ConversationTaskContract => ({
  id: parseUuidV7(id),
  origin,
  status,
  name: "Implement",
  takesTurns: true,
  hasResultSchema: false,
  visitId: taskVisitId === null ? null : parseUuidV7(taskVisitId),
  createdAt: at(minute),
});

const conversation: ConversationContract = {
  id: conversationId,
  projectId,
  workItemId: null,
  status: "working",
  latestTaskStatus: "running",
  messages: [
    message("019e9a92-b432-73e8-9341-3519156fa951", 10, "Now add tests"),
    message(
      "019e9a92-b432-73e8-9341-3519156fa952",
      20,
      "Use the fake clock",
      "steer",
    ),
  ],
  visit: null,
  endsWith: null,
  createdAt: at(0),
  tasks: [
    conversationTask(firstId, "initial", "succeeded", 0, visitId),
    conversationTask(followUpId, "follow_up", "failed", 10, null),
    conversationTask(steerId, "steer", "running", 20, steeredVisitId),
  ],
};

const runsRequested: string[] = [];

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        members: { get: () => Promise.resolve({ data: [], error: null }) },
        tasks: () => ({
          "concurrency-groups": {
            get: () => Promise.resolve({ data: [], error: null }),
          },
        }),
      }),
      tasks: ({ taskId }: { taskId: string }) => ({
        get: () =>
          Promise.resolve({
            data: {
              grants: [],
              pipelineRunStatus: "active",
              ...(api.taskDetail as object),
            },
            error: null,
          }),
        "grant-requests": {
          get: () => Promise.resolve({ data: [], error: null }),
        },
        runs: {
          get: () => {
            runsRequested.push(taskId);
            return Promise.resolve({
              data: runsByTask[taskId] ?? [],
              error: null,
            });
          },
        },
      }),
      "task-runs": () => ({
        logs: {
          get: () =>
            Promise.resolve({
              data: { lines: [], nextOffset: 0, complete: true },
              error: null,
            }),
          archive: {
            get: () => Promise.resolve({ data: { url: null }, error: null }),
          },
        },
      }),
      conversations: () => ({
        get: () => Promise.resolve({ data: conversation, error: null }),
      }),
    },
  }),
}));

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: () => {},
    refresh: () => {},
    prefetch: () => {},
  }),
  usePathname: () => `/alice/demo/runs/tasks/${firstId}`,
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("notFound");
  },
}));

void mock.module("@/app/_lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
}));

const { act, cleanup, render, waitFor } =
  await import("@testing-library/react");
const { TaskPage } = await import("./task-page");

const dividers = (container: HTMLElement) =>
  Array.from(container.querySelectorAll("[data-run-start]")).map(
    (divider) => divider.textContent,
  );

describe("TaskPage transcript across a conversation's Tasks", () => {
  beforeEach(() => {
    resetApi();
    runsRequested.length = 0;
    api.taskDetail = {
      ...buildTask({
        id: firstId,
        status: "succeeded",
        pipelineRunId,
        nodeId: "implement",
        conversationId,
      }),
      visitId,
    };
  });

  afterEach(() => {
    cleanup();
  });

  test("shows every Task's runs, a divider where each later Task starts, and the steer", async () => {
    const view = await act(async () =>
      render(
        await withProjectRoute(
          <TaskPage taskId={firstId} projectId={projectId} />,
          ["comments:write", "executions:write"],
        ),
      ),
    );

    await waitFor(() => {
      expect(dividers(view.container)).toHaveLength(3);
    });
    const [first, followUp, steered] = dividers(view.container);
    expect(first).toContain("Started by pipeline");
    expect(followUp).toContain("Follow-up · Task 2");
    expect(steered).toContain("Steered · Task 3");
    expect(runsRequested).toContain(followUpId);
    expect(runsRequested).toContain(steerId);

    expect(view.getAllByText("Now add tests").length).toBeGreaterThan(0);
    expect(view.getAllByText("Steering").length).toBeGreaterThan(0);
    expect(view.getAllByText("Use the fake clock").length).toBeGreaterThan(0);

    expect(
      view.getAllByRole("button", { name: "Cancel" }).length,
    ).toBeGreaterThan(0);
    expect(view.queryByRole("button", { name: "Retry task" })).toBeNull();
    const [steer] = view.getAllByRole("button", {
      name: "Retry with steering",
    });
    expect(steer?.hasAttribute("disabled")).toBe(true);
    expect(
      view.getAllByText("Available once the run finishes").length,
    ).toBeGreaterThan(0);
    expect(view.getAllByLabelText("Message Scarn").length).toBeGreaterThan(0);
  });
});
