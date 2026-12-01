/**
 * The API, navigation and session fakes and the chat fixture for the Task
 * page's chat tests. Imports `tasks-test-support` first for its DOM, then
 * replaces its client fake with one that also answers the chat's actions.
 */
import { mock } from "bun:test";
import {
  parseUuidV7,
  type ConversationContract,
} from "@scarn/api/frontend-contracts";
import {
  api,
  buildTask,
  buildTaskRun,
  projectId,
  resetApi,
  withProjectRoute,
} from "./tasks-test-support";

export const taskId = "019e9a92-b432-73e8-9341-3519156fa801";
export const conversationId = parseUuidV7(
  "019e9a92-b432-73e8-9341-3519156fa930",
);
export const runId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa990");
export const COMMIT = "0123456789abcdef0123456789abcdef01234567";

type EdenReply = {
  data: unknown;
  error: { status: number; value: unknown } | null;
};

export const ok = (data: EdenReply["data"]): Promise<EdenReply> =>
  Promise.resolve({ data, error: null });

export const failWith = (status: number, code: string): Promise<EdenReply> =>
  Promise.resolve({
    data: null,
    error: { status, value: { status, code, detail: code } },
  });

export const chatApi = {
  get: (): Promise<EdenReply> => ok(buildChat()),
  getCalls: 0,
  replyBodies: [] as { body: string }[],
  reply: (): Promise<EdenReply> => ok(buildChat()),
  retryBodies: [] as { expectedLatestRunId: string | null }[],
  retry: (): Promise<EdenReply> => ok(buildChat()),
  endCalls: 0,
  end: (): Promise<EdenReply> => ok(buildChat({ state: "ended" })),
  deleteCalls: 0,
  pushes: [] as string[],
};

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        members: { get: () => ok(api.members) },
      }),
      tasks: () => ({
        get: () => ok({ grants: [], ...(api.taskDetail as object) }),
        "grant-requests": { get: () => ok(api.grantRequests) },
        runs: { get: () => ok(api.taskRuns) },
      }),
      "task-runs": () => ({
        logs: {
          get: () => ok({ lines: [], nextOffset: 0, complete: true }),
          archive: { get: () => ok({ url: null }) },
        },
      }),
      conversations: () => ({
        get: () => {
          chatApi.getCalls += 1;
          return chatApi.get();
        },
        messages: {
          post: (body: { body: string }) => {
            chatApi.replyBodies.push(body);
            return chatApi.reply();
          },
        },
        retry: {
          post: (body: { expectedLatestRunId: string | null }) => {
            chatApi.retryBodies.push(body);
            return chatApi.retry();
          },
        },
        end: {
          post: () => {
            chatApi.endCalls += 1;
            return chatApi.end();
          },
        },
        delete: () => {
          chatApi.deleteCalls += 1;
          return ok(null);
        },
      }),
    },
  }),
}));

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => {
      chatApi.pushes.push(href);
    },
    replace: () => {},
    refresh: () => {},
    prefetch: () => {},
  }),
  usePathname: () => `/alice/demo/runs/tasks/${taskId}`,
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("notFound");
  },
}));

void mock.module("@/app/_lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: null }) },
}));

export function buildChat(
  overrides: Partial<ConversationContract> = {},
): ConversationContract {
  return {
    id: conversationId,
    projectId,
    workItemId: null,
    status: "agent_turn",
    messages: [
      {
        id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa931"),
        authorKind: "person",
        authorName: "alice",
        taskRunId: null,
        body: "Where is auth handled?",
        createdAt: "2026-10-01T12:00:00.000Z",
      },
    ],
    visit: null,
    endsWith: null,
    createdAt: "2026-10-01T12:00:00.000Z",
    closedAt: null,
    taskId: parseUuidV7(taskId),
    creator: null,
    context: {
      kind: "project_repo",
      repository: "https://github.com/acme/demo",
      branch: "main",
      commit: COMMIT,
      pinnedAt: "2026-10-01T12:00:05.000Z",
    },
    state: "waiting",
    latestRun: { id: runId, status: "succeeded", reason: "initial" },
    error: null,
    capabilities: {
      canReply: true,
      canRetry: true,
      canEnd: true,
      canDelete: true,
    },
    ...overrides,
  };
}

/** Makes `GET /conversations/:id` answer `chat`. */
export function serve(chat: ConversationContract) {
  chatApi.get = () => ok(chat);
}

export function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", {
    configurable: true,
    value: hidden,
  });
}

/** A visible tab, a chat Task with one run, and a waiting chat. */
export function resetChatPage() {
  resetApi();
  api.taskDetail = buildTask({
    status: "succeeded",
    workItem: null,
    conversationId,
    repoConversation: { id: conversationId, title: "Auth question" },
  });
  api.taskRuns = [buildTaskRun({ id: runId, status: "succeeded" })];
  chatApi.get = () => ok(buildChat());
  chatApi.getCalls = 0;
  chatApi.replyBodies.length = 0;
  chatApi.reply = () => ok(buildChat());
  chatApi.retryBodies.length = 0;
  chatApi.retry = () => ok(buildChat());
  chatApi.endCalls = 0;
  chatApi.end = () => ok(buildChat({ state: "ended" }));
  chatApi.deleteCalls = 0;
  chatApi.pushes.length = 0;
  setHidden(false);
}

const { TaskPage } = await import("./task-page");

export async function chatTaskPage(
  permissions = ["comments:write", "executions:write"],
) {
  return await withProjectRoute(
    <TaskPage taskId={taskId} projectId={projectId} />,
    permissions,
  );
}
