import { mock } from "bun:test";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import type { UserNotificationContract } from "@scarn/api/frontend-contracts";
import type { TaskSummary } from "@/components/tasks/task-api";
import type { InboxSummary, InboxWait, InboxWorkItem } from "./inbox-api";

/**
 * Shared harness for the `ProjectInbox` tests: the browser API client is
 * replaced by a stub that serves `state` and records posts in `state.posts`.
 */
export const { buildTask, projectId, withProjectRoute, workItemId } =
  await import("@/components/tasks/tasks-test-support");

type Body = Record<string, unknown> | undefined;

export const state = {
  waitingTasks: [] as TaskSummary[],
  failedTasks: [] as TaskSummary[],
  waits: [] as InboxWait[],
  workItems: [] as InboxWorkItem[],
  summary: null as InboxSummary | null,
  notifications: [] as UserNotificationContract[],
  taskQueries: [] as Record<string, unknown>[],
  posts: [] as { path: string; body: Body }[],
};

export const resetInboxState = () => {
  state.waitingTasks = [];
  state.failedTasks = [];
  state.waits = [];
  state.workItems = [];
  state.summary = summary();
  state.notifications = [];
  state.taskQueries.length = 0;
  state.posts.length = 0;
};

const record = (path: string) => (body?: Body) => {
  state.posts.push({ path, body });
  return Promise.resolve({ data: {}, error: null });
};
const page = (tasks: TaskSummary[]) => ({
  data: { tasks, nextCursor: null, counts: {} },
  error: null,
});

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        tasks: {
          get: ({ query }: { query: Record<string, unknown> }) => {
            state.taskQueries.push(query);
            return Promise.resolve(
              page(
                query["waitingOnMe"] ? state.waitingTasks : state.failedTasks,
              ),
            );
          },
        },
        inbox: {
          waits: {
            get: () =>
              Promise.resolve({
                data: { waits: state.waits, workItems: state.workItems },
                error: null,
              }),
          },
          summary: {
            get: () => Promise.resolve({ data: state.summary, error: null }),
          },
        },
        notifications: Object.assign(
          () => ({
            get: () =>
              Promise.resolve({ data: { deliveries: [] }, error: null }),
          }),
          {
            get: () =>
              Promise.resolve({ data: state.notifications, error: null }),
          },
        ),
      }),
      conversations: ({ conversationId }: { conversationId: string }) => ({
        messages: { post: record(`conversations/${conversationId}/messages`) },
      }),
      "pipeline-executions": ({
        pipelineExecutionId: id,
      }: {
        pipelineExecutionId: string;
      }) => ({
        questions: ({ questionId }: { questionId: string }) => ({
          answer: {
            post: record(
              `pipeline-executions/${id}/questions/${questionId}/answer`,
            ),
          },
        }),
        visits: ({ visitId }: { visitId: string }) => ({
          decision: {
            post: record(
              `pipeline-executions/${id}/visits/${visitId}/decision`,
            ),
          },
        }),
      }),
    },
  }),
}));

void mock.module("next/navigation", () => ({
  useRouter: () => ({ push() {}, refresh() {} }),
  usePathname: () => "/alice/demo/inbox",
  useSearchParams: () => new URLSearchParams(),
}));

export const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { ProjectInbox } = await import("./project-inbox");

Object.defineProperty(document, "hidden", { configurable: true, value: false });

export const conversationId = parseUuidV7(
  "019e9a92-b432-73e8-9341-3519156fa930",
);
export const runId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa910");
export const visitId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa942");
export const questionId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa940");
export const workItem = {
  id: workItemId,
  platformKey: "GH-12",
  title: "Fix the bug",
};
export const waitBase = {
  pipelineExecutionId: runId,
  visitId,
  nodeId: "review",
  pipelineName: "Ship it",
  workItem,
  askedAt: "2026-10-01T12:00:00.000Z",
  waitingOn: [],
};
export const summary = (
  overrides: Partial<InboxSummary> = {},
): InboxSummary => ({
  waitingOnMe: 0,
  failedStartedByMe: 0,
  pipelineWaitsOnMe: 0,
  workItemsWaitingOnMe: 0,
  badgeCount: 0,
  waitingOnOthers: 0,
  ...overrides,
});

export const renderInbox = async () =>
  render(
    await withProjectRoute(
      <ProjectInbox
        projectId={projectId}
        initialNotifications={state.notifications}
        pollIntervalMs={60_000}
      />,
      ["comments:write", "executions:write"],
    ),
  );
