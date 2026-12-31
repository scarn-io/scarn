/**
 * Module mocks, the JSDOM and the render helpers shared by the
 * `execution-detail-view.*.test.tsx` files. Import it before anything that
 * loads React DOM.
 */
import { afterEach, beforeEach, expect, mock, onTestFinished } from "bun:test";
import {
  answerMock,
  createConversationMock,
  decideMock,
  executionId,
  fx,
  getConversationMock,
  getDefinitionMock,
  getExecutionMock,
  getLogsMock,
  getTaskMock,
  getThreadMock,
  getWorkItemMock,
  listCommentsMock,
  listVersionsMock,
  postCommentMock,
  postConversationMessageMock,
  postMessageMock,
  projectId,
  rerunMock,
  resetFixtureState,
  routeMock,
  userId,
} from "./execution-detail-view-fixtures";
import { installDom } from "@/tests/support/install-dom";

// The URL is the source of truth for the selection
// (`execution-detail-params.ts`), so the mock re-parses a settable string on
// every `useSearchParams()` call, the way Next.js re-reads the real URL.
export const replaceMock = mock(() => {});
export const pushMock = mock(() => {});
void mock.module("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: replaceMock, prefetch() {} }),
  usePathname: () => fx.currentPathname,
  useSearchParams: () => new URLSearchParams(fx.currentSearchParamsString),
}));
// React Flow needs DOM APIs jsdom lacks; the stub renders one button per node
// so graph selection is still exercised.
void mock.module("@/components/pipeline-graph/pipeline-graph-view", () => ({
  PipelineGraphView: ({
    nodes,
    onSelectNode,
  }: {
    nodes: { id: string }[];
    onSelectNode?: (nodeId: string) => void;
  }) => (
    <div>
      {nodes.map((node) => (
        <button
          key={node.id}
          type="button"
          data-testid={`pipeline-graph-node-${node.id}`}
          onClick={() => {
            onSelectNode?.(node.id);
          }}
        >
          Graph node
        </button>
      ))}
    </div>
  ),
}));
// The header's Runs-list row polls on its own clock; a static row keeps the
// run's polling tests counting only the execution's timers.
void mock.module("@/components/runs/use-project-run", () => ({
  useProjectRun: () => ({
    run: fx.currentRunRow,
    notFound: false,
    error: "",
    refresh() {},
  }),
}));
void mock.module("@/app/_lib/auth-client", () => ({
  authClient: {
    useSession: () => ({
      data: {
        user: {
          id: userId,
          email: "test@example.com",
          name: "Test User",
          image: null,
        },
      },
    }),
  },
}));
void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      "pipeline-executions": ({
        pipelineExecutionId,
      }: {
        pipelineExecutionId: string;
      }) => ({
        get: getExecutionMock,
        visits: ({ visitId }: { visitId: string }) => {
          expect(pipelineExecutionId).toBe(executionId);
          return {
            rerun: { post: () => rerunMock(visitId) },
            decision: {
              post: (body: Record<string, unknown>) =>
                decideMock(visitId, body),
            },
            messages: {
              post: (body: Record<string, unknown>) =>
                postMessageMock(visitId, body),
            },
            thread: { get: () => getThreadMock(visitId) },
            route: {
              post: (body: Record<string, unknown>) => routeMock(visitId, body),
            },
          };
        },
        questions: ({ questionId }: { questionId: string }) => ({
          answer: {
            post: (body: Record<string, unknown>) =>
              answerMock(questionId, body),
          },
        }),
      }),
      "work-item-comments": { get: listCommentsMock, post: postCommentMock },
      conversations: () => ({
        get: getConversationMock,
        messages: { post: postConversationMessageMock },
        continue: { post: getConversationMock },
        done: { post: getConversationMock },
      }),
      "pipeline-definitions": () => {
        const versions = Object.assign(
          () => ({
            get: () => Promise.resolve({ data: null, error: null }),
            "step-summaries": {
              get: () => Promise.resolve({ data: [], error: null }),
            },
          }),
          { get: listVersionsMock },
        );
        return { get: getDefinitionMock, versions };
      },
      "work-items": () => ({
        get: getWorkItemMock,
      }),
      projects: () => ({
        members: {
          get: () => Promise.resolve({ data: [], error: null }),
        },
        conversations: {
          post: (body: Record<string, unknown>) => createConversationMock(body),
        },
      }),
      "task-runs": ({ taskRunId }: { taskRunId: string }) => ({
        get: () => getTaskMock(taskRunId),
        artifacts: {
          get: () => Promise.resolve({ data: [], error: null }),
        },
        "artifact-bundles": {
          get: () => Promise.resolve({ data: [], error: null }),
        },
        "artifact-failures": {
          get: () => Promise.resolve({ data: [], error: null }),
        },
        logs: {
          get: () => getLogsMock(taskRunId),
          archive: {
            get: () =>
              Promise.resolve({
                data: { url: null, sizeBytes: 0 },
                error: null,
              }),
          },
        },
      }),
    },
  }),
}));

// One JSDOM per test file, installed before React DOM loads: React DOM
// decides at import time whether the DOM can emit `input` events, and
// emotion's style cache binds to the document it first sees.
export const dom = installDom({ pretendToBeVisual: true });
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
export const { act, cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
export const { ExecutionDetailView } = await import("./execution-detail-view");
export const { __resetPipelineGraphSpecCacheForTests } =
  await import("@/components/pipeline-graph/use-pipeline-graph-spec");
export const { ProjectRouteProvider } =
  await import("@/components/project-route-context");
export const { INBOX_CHANGED_EVENT } =
  await import("@/components/inbox/inbox-api");

export const WRITER = ["executions:write"];

export const detailViewTree = (permissions: string[]) => (
  <ProjectRouteProvider
    username="tester"
    projectSlug="demo"
    projectId={projectId}
    isMember
    permissions={permissions}
  >
    <ExecutionDetailView projectId={projectId} executionId={executionId} />
  </ProjectRouteProvider>
);

export const renderDetailView = (permissions: string[] = []) =>
  render(detailViewTree(permissions));

export const rerenderDetailView = (
  view: ReturnType<typeof render>,
  permissions: string[] = [],
) => {
  view.rerender(detailViewTree(permissions));
};

/** Waits until the open re-run dialog has checked the run. */
const waitForRerunCheck = (view: ReturnType<typeof render>) =>
  waitFor(() => {
    const start = view.getByRole("button", { name: /^Start attempt/ });
    expect(start.hasAttribute("disabled")).toBe(false);
  });

/** Opens the re-run dialog from the selected step's `⋯` menu. */
export async function openStepRerun(view: ReturnType<typeof render>) {
  fireEvent.click(
    await waitFor(() => view.getByRole("button", { name: "Step actions" })),
  );
  fireEvent.click(view.getByRole("menuitem", { name: "Re-run from here" }));
  await waitForRerunCheck(view);
}

/** Opens the re-run dialog from the run header. */
export async function openFullRerun(view: ReturnType<typeof render>) {
  fireEvent.click(
    await waitFor(() => view.getByRole("button", { name: "Re-run all steps" })),
  );
  await waitForRerunCheck(view);
}

/** Confirms the open re-run dialog, which starts attempt `number`. */
export function startAttempt(view: ReturnType<typeof render>, number: number) {
  fireEvent.click(
    within(view.getByRole("dialog")).getByRole("button", {
      name: `Start attempt #${String(number)}`,
    }),
  );
}

/** Selects characters of a shown agent text and presses Quote. */
export async function quoteAgentText(
  view: ReturnType<typeof render>,
  text: string,
  start: number,
  end: number,
) {
  const rangePrototype = dom.window.Range.prototype as unknown as {
    getBoundingClientRect?: () => DOMRect;
  };
  const originalRect = rangePrototype.getBoundingClientRect;
  rangePrototype.getBoundingClientRect = () =>
    ({ top: 100, left: 100, width: 50, height: 16 }) as DOMRect;
  onTestFinished(() => {
    rangePrototype.getBoundingClientRect = originalRect;
    window.getSelection()?.removeAllRanges();
  });
  const narration = await waitFor(() => view.getByText(text));
  const textNode = narration.firstChild;
  if (!textNode) throw new Error("Expected narration text");
  const range = document.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, end);
  act(() => {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new window.Event("selectionchange"));
  });
  fireEvent.click(view.getByRole("button", { name: "Quote" }));
  await waitFor(() => view.getByRole("button", { name: "Remove quote" }));
}

export function conversationLines(events: Record<string, unknown>[]) {
  return events.map((event, index) => ({
    seq: index + 1,
    stream: "conversation",
    ts: "2026-06-05T12:00:06.000Z",
    content: JSON.stringify(event),
    level: "info",
  }));
}

export async function flushAsyncWork() {
  await act(async () => {
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve();
    }
  });
}

/** Registers the per-test reset and cleanup; call it inside each top-level `describe`. */
export function setUpDetailViewTests() {
  beforeEach(() => {
    for (const fn of [
      getExecutionMock,
      rerunMock,
      decideMock,
      answerMock,
      listCommentsMock,
      postMessageMock,
      postCommentMock,
      getDefinitionMock,
      listVersionsMock,
      getWorkItemMock,
      getTaskMock,
      getThreadMock,
      getLogsMock,
      getConversationMock,
      postConversationMessageMock,
      createConversationMock,
      routeMock,
      replaceMock,
      pushMock,
    ]) {
      fn.mockClear();
    }
    __resetPipelineGraphSpecCacheForTests();
    resetFixtureState();

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string): MediaQueryList =>
        ({
          addEventListener() {},
          addListener() {},
          dispatchEvent() {
            return false;
          },
          matches: false,
          media: query,
          onchange: null,
          removeEventListener() {},
          removeListener() {},
        }) as MediaQueryList,
      writable: true,
    });
  });

  afterEach(() => {
    cleanup();
  });
}
