/**
 * The New task composer: Enter sends (Shift+Enter doesn't), the environment
 * picker sends the chosen name and remembers it per project, and failures
 * read as words.
 */
import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { installDom } from "@/tests/support/install-dom";

const dom = installDom({ url: "https://app.scarn.io/" });
Object.defineProperty(dom.window.document, "hidden", {
  configurable: true,
  get: () => false,
});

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

const projectId = "019e9a92-b432-73e8-9341-3519156fa900";
const taskId = "019e9a92-b432-73e8-9341-3519156fa901";
const conversationId = "019e9a92-b432-73e8-9341-3519156fa902";

const state = {
  pushed: [] as string[],
  posts: [] as Record<string, unknown>[],
  postError: null as Record<string, unknown> | null,
  taskId: taskId as string | undefined,
  environments: [
    { name: "staging", description: "Staging stack" },
    { name: "local", description: null },
  ],
  setupStatus: null as Record<string, unknown> | null,
};

const setupStatus = (
  presence: "online" | "offline" | "unknown",
  others = 0,
) => ({
  project: { createdAt: null, origin: null },
  presence,
  mine: [],
  others: { online: others },
  firstPipelinePublished: false,
});

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => {
      state.pushed.push(href);
    },
    replace: () => {},
    refresh: () => {},
  }),
  usePathname: () => "/alice/demo",
  useSearchParams: () => new URLSearchParams(),
}));

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        environments: {
          get: () => Promise.resolve({ data: state.environments, error: null }),
        },
        "setup-status": {
          get: () =>
            Promise.resolve(
              state.setupStatus
                ? { data: state.setupStatus, error: null }
                : { data: null, error: { status: 500, value: {} } },
            ),
        },
        "chat-defaults": {
          get: () => Promise.resolve({ data: null, error: null }),
        },
        conversations: {
          post: (body: Record<string, unknown>) => {
            state.posts.push(body);
            return Promise.resolve(
              state.postError
                ? { data: null, error: { value: state.postError } }
                : {
                    data: { id: conversationId, taskId: state.taskId },
                    error: null,
                  },
            );
          },
        },
      }),
    },
  }),
}));

const { act, cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { ProjectRouteProvider } = await import("../project-route-context");
const { NewTaskComposer } = await import("./new-task-composer");
const { INBOX_CHANGED_EVENT } = await import("../inbox/inbox-api");

const storageKey = `scarn:new-task-environment:${projectId}`;

const renderComposer = async () => {
  const view = render(
    <ProjectRouteProvider
      username="alice"
      projectSlug="demo"
      projectId={projectId}
      isMember
    >
      <NewTaskComposer projectId={projectId} autoFocus />
    </ProjectRouteProvider>,
  );
  await act(async () => {
    await Promise.resolve();
  });
  return view;
};

const input = (view: ReturnType<typeof render>) =>
  view.getByLabelText("Describe the task") as HTMLTextAreaElement;

const type = (view: ReturnType<typeof render>, value: string) => {
  fireEvent.change(input(view), { target: { value } });
};

const chooseEnvironment = async (
  view: ReturnType<typeof render>,
  name: string,
) => {
  fireEvent.click(view.getByRole("button", { name: /^Environment:/ }));
  const menu = await within(document.body).findByRole("menu");
  fireEvent.click(within(menu).getByText(name));
};

describe("NewTaskComposer", () => {
  beforeEach(() => {
    state.pushed = [];
    state.posts = [];
    state.postError = null;
    state.taskId = taskId;
    state.setupStatus = setupStatus("online");
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  test("Enter starts a Task in the repo default and opens its Task page", async () => {
    const view = await renderComposer();
    expect(document.activeElement).toBe(input(view));
    type(view, "  How does auth work?  ");
    fireEvent.keyDown(input(view), { key: "Enter" });

    await waitFor(() => {
      expect(state.pushed).toEqual([`/alice/demo/runs/tasks/${taskId}`]);
    });
    expect(state.posts).toEqual([{ body: "How does auth work?" }]);
  });

  test("starting a Task tells run lists to refresh", async () => {
    let changes = 0;
    const onChanged = () => {
      changes += 1;
    };
    window.addEventListener(INBOX_CHANGED_EVENT, onChanged);
    try {
      const view = await renderComposer();
      type(view, "Hi");
      fireEvent.keyDown(input(view), { key: "Enter" });

      await waitFor(() => {
        expect(state.pushed).toHaveLength(1);
      });
      expect(changes).toBe(1);
    } finally {
      window.removeEventListener(INBOX_CHANGED_EVENT, onChanged);
    }
  });

  test("goes through the conversation redirect when the new Task has no id", async () => {
    state.taskId = undefined;
    const view = await renderComposer();
    type(view, "Hi");
    fireEvent.click(view.getByRole("button", { name: "Start task" }));

    await waitFor(() => {
      expect(state.pushed).toEqual([
        `/alice/demo/conversations/${conversationId}`,
      ]);
    });
  });

  test("Shift+Enter doesn't send, and an empty box can't", async () => {
    const view = await renderComposer();
    expect(
      view.getByRole("button", { name: "Start task" }).hasAttribute("disabled"),
    ).toBe(true);
    type(view, "line one");
    fireEvent.keyDown(input(view), { key: "Enter", shiftKey: true });
    await act(async () => {
      await Promise.resolve();
    });
    expect(state.posts).toEqual([]);
  });

  test("Escape leaves the box without sending", async () => {
    const view = await renderComposer();
    type(view, "draft");
    fireEvent.keyDown(input(view), { key: "Escape" });
    expect(document.activeElement).not.toBe(input(view));
    expect(input(view).value).toBe("draft");
    expect(state.posts).toEqual([]);
  });

  test("lists Repo default first, then each environment by name with its description", async () => {
    const view = await renderComposer();
    await waitFor(() => {
      expect(
        view.getByRole("button", { name: "Environment: Repo default" }),
      ).toBeTruthy();
    });
    fireEvent.click(view.getByRole("button", { name: /^Environment:/ }));
    const menu = await within(document.body).findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Repo default", "local", "stagingStaging stack"]);
  });

  test("sends the chosen environment and remembers it for this project", async () => {
    const view = await renderComposer();
    await chooseEnvironment(view, "staging");
    expect(window.localStorage.getItem(storageKey)).toBe("staging");
    type(view, "Check the deploy");
    fireEvent.keyDown(input(view), { key: "Enter" });

    await waitFor(() => {
      expect(state.posts).toEqual([
        {
          body: "Check the deploy",
          overrides: { environment: { name: "staging" } },
        },
      ]);
    });
  });

  test("starts on the remembered environment, or the repo default once it's gone", async () => {
    window.localStorage.setItem(storageKey, "local");
    const view = await renderComposer();
    await waitFor(() => {
      expect(
        view.getByRole("button", { name: "Environment: local" }),
      ).toBeTruthy();
    });
    cleanup();

    window.localStorage.setItem(storageKey, "deleted-env");
    const gone = await renderComposer();
    fireEvent.click(gone.getByRole("button", { name: /^Environment:/ }));
    await within(document.body).findByText("staging");
    fireEvent.keyDown(within(document.body).getByRole("menu"), {
      key: "Escape",
    });
    expect(
      gone.getByRole("button", { name: "Environment: Repo default" }),
    ).toBeTruthy();
    type(gone, "Hi");
    fireEvent.keyDown(input(gone), { key: "Enter" });
    await waitFor(() => {
      expect(state.posts).toEqual([{ body: "Hi" }]);
    });
  });

  const failsWith = async (error: Record<string, unknown>, message: string) => {
    state.postError = error;
    const view = await renderComposer();
    type(view, "Hi");
    fireEvent.keyDown(input(view), { key: "Enter" });
    expect(await view.findByText(message)).toBeTruthy();
    expect(state.pushed).toEqual([]);
    expect(input(view).disabled).toBe(false);
  };

  test("a 403 says the viewer can't start Tasks", async () => {
    await failsWith(
      { status: 403 },
      "You don't have permission to start Tasks on this project.",
    );
  });

  test("a 422 without an environment code means no usable repository", async () => {
    await failsWith(
      { status: 422, detail: "No repository" },
      "This project has no usable repository, so there is nothing to ask about yet.",
    );
  });

  test("a 422 about the environment shows the API's detail", async () => {
    await failsWith(
      {
        status: 422,
        code: "CHAT_CONFIG_ENVIRONMENT_NOT_FOUND",
        detail: 'Environment "staging" was not found',
      },
      'Environment "staging" was not found',
    );
  });

  test("a confirmed offline project says to run scarn work", async () => {
    state.setupStatus = setupStatus("offline");
    const view = await renderComposer();
    expect(
      await view.findByText(/No machine is online for this project/),
    ).toBeTruthy();
  });

  test("an unreadable status hedges instead of claiming offline", async () => {
    state.setupStatus = null;
    const view = await renderComposer();
    expect(await view.findByText(/can't see your machines/)).toBeTruthy();
    expect(view.queryByText(/No machine is online/)).toBeNull();
  });

  test("teammates' machines show as a count", async () => {
    state.setupStatus = setupStatus("online", 2);
    const view = await renderComposer();
    expect(await view.findByText("2 teammates' machines online")).toBeTruthy();
  });
});
