/**
 * The builder page's test harness: a fake API holding one builder session
 * (`state.latest` is its latest draft, `state.draft` its number, who saved
 * it and where it was drafted, `state.history` the drafts before it,
 * `state.chat` its designer chat), the project's presence,
 * a fake router, and graph views that list their nodes. It installs the DOM
 * before React loads, so tests import it first.
 */
import { mock } from "bun:test";
import type { ReactNode } from "react";
import type { AutomationRoundModel } from "@scarn/pipeline-studio-ui";
import type { NodeDecoration } from "@scarn/pipeline-studio-ui/view";
import { libraryCatalog } from "@scarn/sdk/library";
import { type LibraryEntryContract } from "@scarn/core/pipeline-definitions/library/contracts/library-contracts";
import { libraryEntryToContract } from "@scarn/core/pipeline-definitions/library/application/library-entry-contract-mapper";
import { installDom } from "@/tests/support/install-dom";
import {
  PROJECT_ID,
  SESSION_ID,
  draftBody,
  drafted,
  messageId,
  ok,
  problem,
  sessionSaved,
  type FakeDraft,
  type FakeDraftRead,
  type Latest,
  type Response,
} from "./builder-page-test-fixtures";

export {
  PIPELINE_DEFINITION_ID,
  PROJECT_ID,
  SESSION_ID,
  drafted,
  problem,
  runId,
  type FakeDraft,
  type Response,
} from "./builder-page-test-fixtures";

installDom({ url: "https://app.scarn.io/", pretendToBeVisual: true });
Object.assign(globalThis, {
  requestAnimationFrame: (cb: FrameRequestCallback) =>
    setTimeout(() => {
      cb(Date.now());
    }, 0),
  cancelAnimationFrame: (id: number) => {
    clearTimeout(id);
  },
});

type ChatState = "queued" | "running" | "waiting" | "ended" | "failed";

export type FakeChatMessage = {
  authorKind: "person" | "agent";
  body: string;
  taskRunId?: string;
  createdAt?: string;
};

export const state = {
  library: [] as LibraryEntryContract[],
  latest: null as Latest | null,
  draft: {
    number: 1,
    saved: false,
    machineName: null as string | null,
    provider: null as string | null,
    savedByTaskRunId: null as string | null,
    createdAt: "2026-11-01T00:00:00.000Z",
  },
  /** The session's drafts before the latest. */
  history: [] as FakeDraft[],
  /** Runs after each `POST …/drafts`, so a test can store the draft it saved. */
  onDraft: null as ((body: Record<string, unknown>) => void) | null,
  latestReads: 0,
  chat: {
    state: "ended" as ChatState,
    messages: [] as FakeChatMessage[],
  },
  chatReads: 0,
  /** Runs before each read of the chat, so a test can move a turn along. */
  onChatRead: null as (() => void) | null,
  sent: [] as string[],
  presence: "online" as "online" | "offline" | "unknown",
  opens: [] as Record<string, unknown>[],
  drafts: [] as Record<string, unknown>[],
  draftResponses: [] as Response[],
  sessionSaves: 0,
  saveBodies: [] as ({ baseKey?: string } | undefined)[],
  saveResponses: [] as Response[],
  /** The latest draft's library pick, when it is one. */
  libraryPick: null as Record<string, unknown> | null,
  pushed: [] as string[],
};

/** The session's drafts, oldest first: `state.history`, then the latest. */
const allDrafts = (): FakeDraftRead[] => {
  const older = state.history
    .filter((draft) => draft.number !== state.draft.number)
    .map((draft) => ({
      ...draft,
      saved: false,
      machineName: null,
      provider: null,
    }));
  if (!state.latest) return older;
  return [...older, { ...state.draft, latest: state.latest }];
};

/** `GET …/drafts/latest`. */
const latestDrafts = () => ({
  draft: state.latest
    ? {
        ...draftBody({ ...state.draft, latest: state.latest }),
        libraryPick: state.libraryPick,
      }
    : null,
});

/** `GET /conversations/:id` for `state.chat`: the session's designer chat. */
const chatConversation = () => {
  const running = state.chat.state === "running";
  const waiting = state.chat.state === "waiting";
  return {
    id: SESSION_ID,
    projectId: PROJECT_ID,
    workItemId: null,
    status: running ? "working" : "idle",
    latestTaskStatus: running
      ? "running"
      : waiting
        ? "waiting_for_person"
        : state.chat.state === "queued"
          ? "queued"
          : state.chat.state === "failed"
            ? "failed"
            : "succeeded",
    messages: state.chat.messages.map((message, index) => ({
      id: messageId(index),
      authorKind: message.authorKind,
      authorName: message.authorKind === "person" ? "alice" : null,
      taskRunId: message.taskRunId ?? null,
      kind: "reply",
      quoteText: null,
      body: message.body,
      createdAt: message.createdAt ?? "2026-11-01T00:00:00.000Z",
    })),
    visit: null,
    endsWith: null,
    createdAt: "2026-11-01T00:00:00.000Z",
    taskId: "01890a5d-ac96-774b-bcce-b302099a8060",
    creator: null,
    state: state.chat.state,
    latestRun: null,
    error: null,
    capabilities: {
      canReply: true,
      canRetry: true,
      canEnd: true,
      canDelete: true,
    },
  };
};

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      conversations: () => ({
        get: () => {
          state.chatReads += 1;
          state.onChatRead?.();
          return Promise.resolve(ok(chatConversation()));
        },
        messages: {
          post: ({ body }: { body: string }) => {
            state.sent.push(body);
            state.chat.messages.push({ authorKind: "person", body });
            state.chat.state = "queued";
            return Promise.resolve(ok(chatConversation()));
          },
        },
      }),
      projects: () => ({
        "setup-status": {
          get: () =>
            Promise.resolve(
              ok({
                project: { createdAt: null, origin: null },
                presence: state.presence,
                mine: [],
                others: { online: 0 },
                firstPipelinePublished: false,
              }),
            ),
        },
        library: {
          get: () => Promise.resolve(ok(state.library)),
        },
        builder: {
          conversations: {
            post: (body: Record<string, unknown>) => {
              state.opens.push(body);
              return Promise.resolve(ok({ id: SESSION_ID }));
            },
          },
          sessions: () => ({
            drafts: Object.assign(
              ({ number }: { number: number }) => ({
                get: () => {
                  const draft = allDrafts().find(
                    (entry) => entry.number === number,
                  );
                  return Promise.resolve(
                    draft
                      ? ok(draftBody(draft))
                      : problem(404, "BUILDER_DRAFT_NOT_FOUND", "No draft"),
                  );
                },
              }),
              {
                get: () =>
                  Promise.resolve(
                    ok(
                      allDrafts().map((draft) => ({
                        number: draft.number,
                        savedByTaskRunId: draft.savedByTaskRunId,
                        createdAt: draft.createdAt,
                        saved: draft.saved,
                        libraryPick: null,
                      })),
                    ),
                  ),
                post: (body: Record<string, unknown>) => {
                  state.drafts.push(body);
                  const response =
                    state.draftResponses.shift() ?? drafted("bug-repro");
                  if (response.error === null) state.onDraft?.(body);
                  return Promise.resolve(response);
                },
                latest: {
                  get: () => {
                    state.latestReads += 1;
                    return Promise.resolve(ok(latestDrafts()));
                  },
                },
              },
            ),
            save: {
              post: (body?: { baseKey?: string }) => {
                state.sessionSaves += 1;
                state.saveBodies.push(body);
                return Promise.resolve(
                  state.saveResponses.shift() ?? sessionSaved("bug-repro"),
                );
              },
            },
          }),
        },
      }),
    },
  }),
}));

void mock.module("next/navigation", () => ({
  useRouter: () => ({
    push: (href: string) => {
      state.pushed.push(href);
    },
    replace: () => {},
    refresh: () => {},
    prefetch: () => {},
  }),
  usePathname: () => "/alice/demo/pipelines/new",
  useSearchParams: () => new URLSearchParams(),
}));

const realView = await import("@scarn/pipeline-studio-ui/view");

void mock.module("@scarn/pipeline-studio-ui/view", () => ({
  ...realView,
  AutomationRoundView: ({ model }: { model: AutomationRoundModel }) => (
    <ul aria-label="Automation graph">
      {[...model.nodes.values()].map((node) => (
        <li key={node.id}>{node.label}</li>
      ))}
    </ul>
  ),
}));

void mock.module("@/components/pipeline-graph/pipeline-graph-view", () => ({
  PipelineGraphView: ({
    nodes,
    decorateNode,
  }: {
    nodes: { id: string; data: { issues: { code: string }[] } }[];
    decorateNode?: (node: never) => NodeDecoration;
  }) => (
    <ul aria-label="Pipeline graph">
      {nodes.map((node) => (
        <li key={node.id} data-testid={`node-${node.id}`}>
          {node.id}
          <span>{decorateNode?.(node as never).badge?.label ?? ""}</span>
          <span>{node.data.issues.map((issue) => issue.code).join(" ")}</span>
        </li>
      ))}
    </ul>
  ),
}));

export const { cleanup, fireEvent, render, waitFor, within } =
  await import("@testing-library/react");
const { ProjectRouteProvider } =
  await import("@/components/project-route-context");
const { BuilderPage } = await import("./builder-page");

const withRoute = (children: ReactNode) => (
  <ProjectRouteProvider
    username="alice"
    projectSlug="demo"
    projectId={PROJECT_ID}
    isMember
    permissions={["pipelines:write"]}
  >
    {children}
  </ProjectRouteProvider>
);

export const renderBuilder = (
  props: {
    starterKey?: string | null;
    sessionId?: string | null;
    welcome?: boolean;
    tag?: string | null;
    chatPollIntervalsMs?: { active: number; idle: number };
  } = {},
) =>
  render(
    withRoute(
      <BuilderPage
        projectId={PROJECT_ID}
        starterKey={props.starterKey ?? null}
        sessionId={props.sessionId ?? null}
        welcome={props.welcome ?? false}
        tag={props.tag ?? null}
        chatPollIntervalsMs={props.chatPollIntervalsMs ?? SLOW_POLL}
      />,
    ),
  );

/** Polls too slow to fire during a test. */
const SLOW_POLL = { active: 60_000, idle: 60_000 };

export const renderSession = (
  starterKey: string | null = "scarn/bug-repro",
  chatPollIntervalsMs?: { active: number; idle: number },
) =>
  renderBuilder({
    starterKey,
    sessionId: SESSION_ID,
    ...(chatPollIntervalsMs ? { chatPollIntervalsMs } : {}),
  });

/** The bug-repro library entry, with what a test reads of its default build. */
export const bugRepro = () => {
  const entry = state.library.find((each) => each.ref === "scarn/bug-repro");
  if (!entry?.bundle?.pipeline || entry.trigger === null) {
    throw new Error("No bug-repro starter");
  }
  return {
    ...entry,
    bundle: entry.bundle,
    trigger: entry.trigger,
    pipeline: entry.bundle.pipeline.document,
  };
};

export const draftOf = (starter: LibraryEntryContract): Latest => ({
  steps: (starter.bundle?.steps ?? []).map(({ base, ...step }) => {
    void base;
    return step;
  }),
  pipeline: starter.bundle?.pipeline?.document ?? null,
  automation: starter.bundle?.automation?.document ?? null,
});

export const saveButton = (view: ReturnType<typeof render>, name = "Save") =>
  view.getByRole("button", { name }) as HTMLButtonElement;

export function resetBuilderState(): void {
  state.library = libraryCatalog.map(libraryEntryToContract);
  state.latest = draftOf(bugRepro());
  state.draft = {
    number: 1,
    saved: false,
    machineName: null,
    provider: null,
    savedByTaskRunId: null,
    createdAt: "2026-11-01T00:00:00.000Z",
  };
  state.history = [];
  state.onDraft = null;
  state.latestReads = 0;
  state.chat = { state: "ended", messages: [] };
  state.chatReads = 0;
  state.onChatRead = null;
  state.sent = [];
  state.presence = "online";
  state.opens = [];
  state.drafts = [];
  state.draftResponses = [];
  state.sessionSaves = 0;
  state.saveBodies = [];
  state.saveResponses = [];
  state.libraryPick = null;
  state.pushed = [];
}
