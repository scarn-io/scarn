import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { RepoConversationOverrides } from "@/components/repo-conversations/repo-conversation-api";
import { installDom } from "@/tests/support/install-dom";

const dom = installDom({ url: "https://app.scarn.io/" });
Object.assign(globalThis, {
  Event: dom.window.Event,
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    setTimeout(() => {
      cb(Date.now());
    }, 0),
  cancelAnimationFrame: (id: number) => {
    clearTimeout(id);
  },
});

type PostBody = { body: string; overrides?: RepoConversationOverrides };

const PROJECT_ID = "01966a2c-9494-7db5-aa46-0f8f5cbbe000";
const TASK_ID = "0198f2c4-0000-7000-8000-000000000001";

const apiState = {
  postCalls: [] as PostBody[],
  defaultCanPush: false,
  pushes: [] as string[],
};

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (path: string) => {
      apiState.pushes.push(path);
    },
    replace: () => {},
    refresh: () => {},
  }),
  usePathname: () => "/alice/demo",
  useSearchParams: () => new URLSearchParams(),
  notFound: () => {
    throw new Error("notFound");
  },
}));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        conversations: {
          post: (body: PostBody) => {
            apiState.postCalls.push(body);
            return Promise.resolve({
              data: { id: "c1", taskId: TASK_ID },
              error: null,
            });
          },
        },
        "chat-defaults": {
          get: () =>
            Promise.resolve({
              data: {
                effective: {
                  git: {
                    baseBranch: null,
                    gitCredentials: apiState.defaultCanPush ? "auto" : "none",
                  },
                },
              },
              error: null,
            }),
        },
        environments: {
          get: () =>
            Promise.resolve({
              data: [{ name: "staging", description: null }],
            }),
        },
      }),
    },
  }),
}));

const { cleanup, fireEvent, render, waitFor } =
  await import("@testing-library/react");
const { NewTaskComposer } = await import("./new-task-composer");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");

const field = (element: HTMLElement) => element as HTMLInputElement;

const WARNING =
  "Agents in chats can push branches to this repo using the worker's git credentials. Protect your base branch.";

const renderComposer = () =>
  render(
    <ProjectRouteProvider
      username="tester"
      projectSlug="demo"
      projectId={PROJECT_ID}
      isMember
      permissions={["executions:write"]}
    >
      <NewTaskComposer projectId={PROJECT_ID} />
    </ProjectRouteProvider>,
  );

const ask = (view: ReturnType<typeof render>) => {
  fireEvent.change(view.getByLabelText("Describe the task"), {
    target: { value: "What does this do?" },
  });
  fireEvent.click(view.getByRole("button", { name: "Start task" }));
};

describe("NewTaskComposer chat options", () => {
  beforeEach(() => {
    apiState.postCalls.length = 0;
    apiState.pushes.length = 0;
    apiState.defaultCanPush = false;
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  test("sends no overrides by default", async () => {
    const view = renderComposer();

    ask(view);

    await waitFor(() => {
      expect(apiState.pushes).toHaveLength(1);
    });
    expect(apiState.postCalls).toEqual([{ body: "What does this do?" }]);
  });

  test("sends only the options that were changed", async () => {
    const view = renderComposer();

    fireEvent.click(view.getByRole("button", { name: "Chat options" }));
    fireEvent.change(view.getByLabelText("Base branch"), {
      target: { value: " develop " },
    });
    fireEvent.click(view.getByRole("switch", { name: "Agent can push" }));
    expect(view.getByText(WARNING)).toBeTruthy();
    ask(view);

    await waitFor(() => {
      expect(apiState.postCalls).toHaveLength(1);
    });
    expect(apiState.postCalls[0]).toEqual({
      body: "What does this do?",
      overrides: { git: { baseBranch: "develop", gitCredentials: "auto" } },
    });
  });

  test("toggling Agent can push back to the default sends nothing", async () => {
    apiState.defaultCanPush = true;
    const view = renderComposer();

    fireEvent.click(view.getByRole("button", { name: "Chat options" }));
    const toggle = field(view.getByRole("switch", { name: "Agent can push" }));
    await waitFor(() => {
      expect(toggle.checked).toBe(true);
    });
    fireEvent.click(toggle);
    fireEvent.click(toggle);
    ask(view);

    await waitFor(() => {
      expect(apiState.postCalls).toHaveLength(1);
    });
    expect(apiState.postCalls[0]).toEqual({ body: "What does this do?" });
  });
});

describe("toChatOverrides", () => {
  test("combines the picked environment with the changed options", async () => {
    const { toChatOverrides, NO_CHAT_OPTIONS } =
      await import("./new-chat-options");

    expect(toChatOverrides(null, NO_CHAT_OPTIONS, false)).toBeUndefined();
    expect(toChatOverrides("staging", NO_CHAT_OPTIONS, false)).toEqual({
      environment: { name: "staging" },
    });
    expect(
      toChatOverrides(
        "staging",
        { ...NO_CHAT_OPTIONS, baseBranch: "develop" },
        false,
      ),
    ).toEqual({
      environment: { name: "staging" },
      git: { baseBranch: "develop" },
    });
  });
});
