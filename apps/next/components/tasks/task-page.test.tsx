import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  parseUuidV7,
  type ConversationContract,
} from "@scarn/api/frontend-contracts";
import type { TaskConcurrencyGroupContract } from "@scarn/core/tasks/task/contracts/task-concurrency-group-contracts";
import {
  api,
  buildTask,
  buildTaskRun,
  projectId,
  resetApi,
  withProjectRoute,
} from "./tasks-test-support";

const taskId = "019e9a92-b432-73e8-9341-3519156fa801";
const conversationId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa920");
const pipelineRunId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa930");
const viewerId = "019e9a92-b432-73e8-9341-3519156fa700";
const pathname = `/alice/demo/runs/tasks/${taskId}`;

let conversation: ConversationContract | null = null;
let concurrencyGroups: TaskConcurrencyGroupContract[] = [];
let search = "";
let session: { user: { id: string } } | null = null;
const replaced: string[] = [];

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        members: {
          get: () => Promise.resolve({ data: api.members, error: null }),
        },
        tasks: () => ({
          "concurrency-groups": {
            get: () =>
              Promise.resolve({ data: concurrencyGroups, error: null }),
          },
        }),
      }),
      tasks: () => ({
        get: () =>
          Promise.resolve({
            data:
              api.taskDetail === null
                ? null
                : { grants: [], ...(api.taskDetail as object) },
            error: null,
          }),
        "grant-requests": {
          get: () => Promise.resolve({ data: api.grantRequests, error: null }),
        },
        runs: {
          get: () => Promise.resolve({ data: api.taskRuns, error: null }),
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
        get: () =>
          Promise.resolve(
            conversation
              ? { data: conversation, error: null }
              : { data: null, error: { status: 404, value: {} } },
          ),
      }),
    },
  }),
}));

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: () => {},
    replace: (href: string) => {
      replaced.push(href);
      search = href.split("?")[1] ?? "";
    },
    refresh: () => {},
    prefetch: () => {},
  }),
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
  notFound: () => {
    throw new Error("notFound");
  },
}));

void mock.module("@/app/_lib/auth-client", () => ({
  authClient: { useSession: () => ({ data: session }) },
}));

const { act, cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
const { TaskPage } = await import("./task-page");

function buildConversation(
  overrides: Partial<ConversationContract> = {},
): ConversationContract {
  return {
    id: conversationId,
    projectId,
    workItemId: null,
    status: "idle",
    latestTaskStatus: "waiting_for_person",
    messages: [],
    visit: null,
    endsWith: null,
    createdAt: "2026-10-01T12:00:00.000Z",
    ...overrides,
  };
}

const page = async () =>
  await withProjectRoute(<TaskPage taskId={taskId} projectId={projectId} />, [
    "comments:write",
  ]);

const renderPage = async () => {
  const view = await act(async () => render(await page()));
  await view.findAllByRole("heading", { name: "Implement" });
  return view;
};

const toggle = (view: Awaited<ReturnType<typeof renderPage>>, name: string) =>
  view.getAllByRole("button", { name })[0];

describe("TaskPage", () => {
  beforeEach(() => {
    resetApi();
    conversation = null;
    concurrencyGroups = [];
    search = "";
    session = null;
    replaced.length = 0;
  });

  afterEach(() => {
    cleanup();
  });

  test("an agent Task opens on its transcript", async () => {
    api.taskDetail = buildTask({ status: "succeeded" });
    api.taskRuns = [buildTaskRun({ status: "succeeded" })];
    const view = await renderPage();

    expect(toggle(view, "Transcript")?.getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(view.getByRole("region", { name: "Transcript" })).toBeTruthy();
    expect(view.queryByRole("combobox", { name: "Logs run" })).toBeNull();
  });

  test("a code Task has no transcript and opens on its logs", async () => {
    api.taskDetail = buildTask({ kind: "code", status: "succeeded" });
    api.taskRuns = [buildTaskRun({ status: "succeeded" })];
    const view = await renderPage();

    expect(toggle(view, "Logs")?.getAttribute("aria-pressed")).toBe("true");
    expect(toggle(view, "Transcript")?.hasAttribute("disabled")).toBe(true);
    expect(view.getByRole("region", { name: "Logs" })).toBeTruthy();
  });

  test("a waiting work-item Task shows the reply box", async () => {
    api.taskDetail = buildTask({
      status: "waiting_for_person",
      waitingOnYou: true,
      conversationId,
    });
    api.taskRuns = [buildTaskRun({ status: "yielded" })];
    conversation = buildConversation();
    const view = await renderPage();

    expect(
      await view.findByRole("textbox", { name: "Message Scarn" }),
    ).toBeTruthy();
    expect(view.getAllByText("Waiting on you").length).toBeGreaterThan(0);
  });

  test("a conversation whose Task ended still shows the reply box", async () => {
    api.taskDetail = buildTask({ status: "succeeded", conversationId });
    api.taskRuns = [buildTaskRun({ status: "succeeded" })];
    conversation = buildConversation({ latestTaskStatus: "succeeded" });
    const view = await renderPage();

    expect(
      await view.findAllByText("This conversation has ended."),
    ).toHaveLength(1);
    expect(view.getByRole("textbox", { name: "Message Scarn" })).toBeTruthy();
  });

  test("a pipeline step's Task shows the reply box, not a link to its step", async () => {
    api.taskDetail = buildTask({
      status: "waiting_for_person",
      pipelineRunId,
      nodeId: "implement",
      conversationId,
    });
    api.taskRuns = [buildTaskRun({ status: "yielded" })];
    conversation = buildConversation();
    const view = await renderPage();

    expect(
      await view.findByRole("textbox", { name: "Message Scarn" }),
    ).toBeTruthy();
    expect(view.queryByRole("link", { name: "Open step" })).toBeNull();
    expect(view.queryByText(/This Task is a pipeline step/)).toBeNull();
  });

  test("a run's Output link opens Logs on that run", async () => {
    api.taskDetail = buildTask({ status: "succeeded" });
    api.taskRuns = [
      buildTaskRun({ status: "failed" }),
      buildTaskRun({
        id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa812"),
        turn: 1,
        attempt: 2,
        status: "succeeded",
      }),
    ];
    const view = await renderPage();

    const [firstOutput, ...laterOutputs] = view.getAllByRole("button", {
      name: "Output",
    });
    expect(laterOutputs).toHaveLength(1);
    if (!firstOutput) throw new Error("No Output link");
    fireEvent.click(firstOutput);
    expect(replaced.at(-1)).toBe(`${pathname}?view=logs&run=1`);

    view.rerender(await page());
    await waitFor(() => {
      expect(
        view.getByRole("combobox", { name: "Logs run" }).textContent,
      ).toContain("Run 1");
    });
    expect(toggle(view, "Logs")?.getAttribute("aria-pressed")).toBe("true");
  });

  test("a Task waiting for a concurrency slot names the full group and its holders", async () => {
    const holderId = parseUuidV7("019e9a92-b432-73e8-9341-3519156fa850");
    api.taskDetail = buildTask({ status: "waiting_for_concurrency_slot" });
    concurrencyGroups = [
      {
        groupId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa860"),
        kind: "named",
        name: "jira",
        per: "project",
        scope: null,
        max: 1,
        waiting: 5,
        liveTasks: 1,
        waitingTasks: 1,
        full: true,
        heldBy: [{ id: holderId, name: "Sync Jira", status: "running" }],
      },
      {
        groupId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa861"),
        kind: "step",
        name: "implement",
        per: "workItem",
        scope: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa901"),
        max: null,
        waiting: null,
        liveTasks: 0,
        waitingTasks: 1,
        full: false,
        heldBy: [],
      },
    ];
    const view = await renderPage();

    const [group] = await view.findAllByTestId("task-full-concurrency-group");
    expect(group?.textContent).toContain("jira");
    expect(group?.textContent).toContain("Named group, project, max 1");
    expect(group?.textContent).not.toContain("implement");
    const [holder] = view.getAllByRole("link", { name: "Sync Jira" });
    expect(holder?.getAttribute("href")).toBe(
      `/alice/demo/runs/tasks/${holderId}`,
    );
  });

  test("a running Task reads no concurrency groups", async () => {
    api.taskDetail = buildTask({ status: "running" });
    const view = await renderPage();

    expect(view.queryByText("Waiting for a concurrency slot")).toBeNull();
  });

  test("a Task holding the repo grant whose run sat queued explains the wait", async () => {
    api.taskDetail = {
      ...buildTask({ status: "queued" }),
      grants: [{ resource: "repo", action: "write", scope: "self" }],
    };
    api.taskRuns = [
      buildTaskRun({ status: "queued", createdAt: "2026-10-01T12:00:00.000Z" }),
    ];
    const view = await renderPage();

    expect(view.getAllByTestId("task-waiting-reason")[0]?.textContent).toBe(
      "Waiting for a worker whose owner can write code",
    );
  });

  test("a queued Task without the repo grant gives no waiting reason", async () => {
    api.taskDetail = buildTask({ status: "queued" });
    api.taskRuns = [
      buildTaskRun({ status: "queued", createdAt: "2026-10-01T12:00:00.000Z" }),
    ];
    const view = await renderPage();

    expect(view.queryByTestId("task-waiting-reason")).toBeNull();
  });

  test('"Started by" reads "you" for the viewer\'s own Task', async () => {
    session = { user: { id: viewerId } };
    api.taskDetail = buildTask({ status: "succeeded" });
    const view = await renderPage();

    expect(view.getByTestId("task-started-by").textContent).toBe("you");
  });

  test("a scheduled Task is named by its schedule and names who used Run now", async () => {
    api.taskDetail = buildTask({
      name: null,
      workItem: null,
      scheduledFor: "2026-11-01T12:00:00.000Z",
      startedBy: {
        kind: "schedule",
        automationId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa921"),
        key: "poller",
        title: "Poller",
        schedule: {
          id: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa922"),
          key: "hourly",
          removed: true,
        },
        user: {
          userId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa923"),
          username: "bob",
        },
      },
    });
    const view = await act(async () => render(await page()));

    await view.findAllByRole("heading", { name: "Poller · hourly" });
    expect(view.getByTestId("task-started-by").textContent).toBe(
      "Run now by bob · Poller · hourly (removed)",
    );
  });

  test("a Slack chat names its sender and channel and links to the thread", async () => {
    const permalink =
      "https://app.slack.com/client/T1/C1/thread/C1-1700000000.000100";
    api.taskDetail = buildTask({
      status: "running",
      workItem: null,
      startedBy: {
        kind: "integration",
        integrationId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa931"),
        provider: "slack",
        slack: {
          senderName: "Dana",
          channelId: "C1",
          channelName: "support",
          permalink,
        },
      },
    });
    const view = await renderPage();

    expect(view.getByTestId("task-started-by").textContent).toBe(
      "Started from Slack by Dana in #support",
    );
    expect(
      view
        .getByRole("link", { name: "Started from Slack" })
        .getAttribute("href"),
    ).toBe(permalink);
  });

  test("an integration Task without Slack details reads its provider", async () => {
    api.taskDetail = buildTask({
      workItem: null,
      startedBy: {
        kind: "integration",
        integrationId: parseUuidV7("019e9a92-b432-73e8-9341-3519156fa932"),
        provider: "slack",
      },
    });
    const view = await renderPage();

    expect(view.getByTestId("task-started-by").textContent).toBe("Slack");
  });
});
