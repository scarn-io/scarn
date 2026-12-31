/** Shared state, API mocks and run builders for the run view's tests. */
import {
  parseUuidV7,
  type PipelineExecutionContract,
  type PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import { mock } from "bun:test";
import {
  buildRunExecution,
  buildRunVersion,
  buildTask,
  buildVisit,
  buildVisitTask,
} from "./execution-detail-view.test-helpers";

export const projectId = "019e709b-574f-742c-8fda-00a1bcc71b9d";
export const executionId = "019e9a92-b432-73e8-9341-3519156fa696";
export const reviewVisitId = "019e9a92-b432-73e8-9341-3519156fa698";
export const approveVisitId = "019e9a92-b432-73e8-9341-3519156fa711";
export const doneVisitId = "019e9a92-b432-73e8-9341-3519156fa712";
export const taskId = "019e9a92-b432-73e8-9341-3519156fa699";
export const followUpTaskId = "019e9a92-b432-73e8-9341-3519156fa710";
export const userId = "019e9a92-b432-73e8-9341-3519156fa701";
export const questionId = "019e9a92-b432-73e8-9341-3519156fa720";
export const questionCommentId = "019e9a92-b432-73e8-9341-3519156fa721";
export const conversationId = "019e9a92-b432-73e8-9341-3519156fa730";

export type RunShape = "succeeded" | "waiting" | "running" | "cancelled";

export function buildExecution(
  shape: RunShape = "succeeded",
  {
    reviewTaskStatus,
    workBranch = null,
  }: {
    reviewTaskStatus?: "queued" | "running" | "succeeded";
    workBranch?: string | null;
  } = {},
): PipelineExecutionContract {
  const taskStatus =
    reviewTaskStatus ?? (shape === "running" ? "running" : "succeeded");
  const review = buildVisit({
    id: reviewVisitId,
    nodeId: "review",
    status: taskStatus === "succeeded" ? "succeeded" : "active",
    tasks: [buildVisitTask({ taskId, status: taskStatus, workBranch })],
    result: taskStatus === "succeeded" ? { ok: true } : null,
    resultTaskId: taskStatus === "succeeded" ? parseUuidV7(taskId) : null,
    completedAt: taskStatus === "succeeded" ? "2026-06-05T12:00:10.000Z" : null,
  });
  const approve = buildVisit({
    id: approveVisitId,
    nodeId: "approve",
    nodeKind: "wait",
    waitFor: "decision",
    actions: [
      { key: "approve", label: "Approve", body: "optional" },
      { key: "reject", label: "Reject", body: "optional" },
    ],
    fromVisitId: review.id,
    transition: { kind: "route", index: 0 },
    status: shape === "waiting" ? "waiting" : "succeeded",
    result:
      shape === "waiting" ? null : { action: "approve", body: "Looks right" },
    resolvedByUserId: shape === "waiting" ? null : parseUuidV7(userId),
    resolvedAt: shape === "waiting" ? null : "2026-06-05T12:00:20.000Z",
    createdAt: "2026-06-05T12:00:11.000Z",
    completedAt: shape === "waiting" ? null : "2026-06-05T12:00:20.000Z",
  });
  const done = buildVisit({
    id: doneVisitId,
    nodeId: "done",
    nodeKind: "succeed",
    fromVisitId: approve.id,
    transition: { kind: "route", index: 0 },
    createdAt: "2026-06-05T12:00:21.000Z",
    completedAt: "2026-06-05T12:00:21.000Z",
  });
  const visits =
    shape === "running"
      ? [review]
      : shape === "waiting"
        ? [review, approve]
        : [review, approve, done];
  return buildRunExecution({
    id: executionId,
    runStatus:
      shape === "running"
        ? "active"
        : shape === "cancelled"
          ? "cancelled"
          : shape,
    status: shape,
    visits,
  });
}

export const getExecutionMock = mock(() =>
  Promise.resolve({ data: fx.currentExecution, error: null }),
);
export const rerunMock = mock((visitId: string) => {
  fx.rerunVisitIds.push(visitId);
  return Promise.resolve(fx.rerunResponse());
});
export const decideMock = mock(
  (visitId: string, body: Record<string, unknown>) => {
    fx.decideCalls.push({ visitId, body });
    return Promise.resolve({ data: fx.currentExecution, error: null });
  },
);
export const answerMock = mock(
  (questionId: string, body: Record<string, unknown>) => {
    fx.answerCalls.push({ questionId, body });
    return Promise.resolve({ data: fx.currentExecution, error: null });
  },
);
export const listCommentsMock = mock(() =>
  Promise.resolve({
    data: [{ id: questionCommentId, body: "Which browser was it?" }],
    error: null,
  }),
);
export const postCommentMock = mock(() =>
  Promise.resolve({ data: { id: "c1" }, error: null }),
);
export const PHASES: Record<
  string,
  { status: string; latestTaskStatus: string }
> = {
  waiting_for_person: {
    status: "idle",
    latestTaskStatus: "waiting_for_person",
  },
  reply_pending: { status: "queued", latestTaskStatus: "queued" },
  ended: { status: "idle", latestTaskStatus: "succeeded" },
};
export const buildConversation = (phase = "waiting_for_person") => ({
  id: conversationId,
  projectId,
  workItemId: fx.currentExecution.workItemId,
  ...PHASES[phase],
  messages: [
    {
      id: "019e9a92-b432-73e8-9341-3519156fa731",
      authorKind: "agent",
      kind: "reply",
      quoteText: null,
      authorName: null,
      taskRunId: taskId,
      body: "SAML only, or SAML and OIDC?",
      createdAt: "2026-06-05T12:00:10.000Z",
    },
    ...fx.extraConversationMessages,
  ],
  visit: {
    pipelineExecutionId: executionId,
    visitId: reviewVisitId,
    nodeId: "review",
  },
  endsWith: fx.conversationEndsWith,
  createdAt: "2026-06-05T12:00:10.000Z",
});
export const getConversationMock = mock(() =>
  Promise.resolve({
    data: buildConversation(fx.conversationStatus),
    error: null,
  }),
);
export const postConversationMessageMock = mock(
  (body: Record<string, unknown>) => {
    fx.conversationMessageBodies.push(body);
    fx.conversationStatus = "reply_pending";
    return Promise.resolve({
      data: buildConversation("reply_pending"),
      error: null,
    });
  },
);
export const askTaskId = "019e9a92-b432-73e8-9341-3519156fa740";
export const createConversationMock = mock((body: Record<string, unknown>) => {
  fx.createdConversationBodies.push(body);
  return Promise.resolve({
    data: { ...buildConversation("working"), taskId: askTaskId },
    error: null,
  });
});
export const defaultMessageResponse = () => ({
  data: { pipelineExecution: fx.currentExecution } as unknown,
  error: null as unknown,
});
export const postMessageMock = mock(
  (visitId: string, body: Record<string, unknown>) => {
    fx.messageVisitId = visitId;
    fx.messageBody = body;
    return Promise.resolve(fx.messageResponse());
  },
);
export const routeMock = mock(
  (visitId: string, body: Record<string, unknown>) => {
    fx.routeCalls.push({ visitId, body });
    return Promise.resolve(fx.routeResponse(body));
  },
);
export const buildDefinition = () => {
  const version = fx.currentVersion();
  return {
    id: version.pipelineDefinitionId,
    projectId,
    key: "quality-gate-pipeline",
    name: "Quality gate pipeline",
    archivedAt: null,
    currentVersion: version,
    createdAt: "2026-06-05T12:00:00.000Z",
    updatedAt: "2026-06-05T12:00:00.000Z",
  };
};
export const getDefinitionMock = mock(() =>
  Promise.resolve({ data: buildDefinition(), error: null }),
);
export const listVersionsMock = mock(() =>
  Promise.resolve({ data: [], error: null }),
);

export function buildThreadRun(
  overrides: Partial<{
    taskRunId: string;
    previousTaskRunId: string | null;
    status: string;
    createdAt: string;
    sessionRestored: boolean | null;
  }> = {},
) {
  return {
    taskRunId: taskId,
    previousTaskRunId: null,
    status: "succeeded",
    createdAt: "2026-06-05T12:00:05.000Z",
    sessionRestored: null,
    ...overrides,
  };
}
export const getThreadMock = mock((visitId: string) => {
  void visitId;
  return Promise.resolve({ data: fx.threadResponse(), error: null });
});
export const getLogsMock = mock((requestedTaskId: string) => {
  void requestedTaskId;
  return Promise.resolve({
    data: {
      lines: fx.logLines,
      nextOffset: fx.logLines.length,
      complete: true,
    },
    error: null,
  });
});
export const getWorkItemMock = mock(() =>
  Promise.resolve({
    data: null,
    error: { value: new Error("work item unavailable") },
  }),
);
export const getTaskMock = mock((requestedTaskId: string) =>
  Promise.resolve({
    data: buildTask({ id: requestedTaskId, projectId }),
    error: null,
  }),
);

type CallLog<Key extends string> = ({ [K in Key]: string } & {
  body: Record<string, unknown>;
})[];

export type DetailViewFixtureState = {
  currentExecution: PipelineExecutionContract;
  rerunVisitIds: string[];
  rerunResponse: () => { data: unknown; error: unknown };
  decideCalls: CallLog<"visitId">;
  answerCalls: CallLog<"questionId">;
  conversationStatus: string;
  conversationEndsWith: string;
  extraConversationMessages: Record<string, unknown>[];
  conversationMessageBodies: Record<string, unknown>[];
  createdConversationBodies: Record<string, unknown>[];
  messageVisitId: string | null;
  messageBody: Record<string, unknown> | null;
  messageResponse: () => { data: unknown; error: unknown };
  routeCalls: CallLog<"visitId">;
  routeResponse: (body: Record<string, unknown>) => {
    data: unknown;
    error: unknown;
  };
  currentVersion: () => PipelineVersionContract;
  threadResponse: () => unknown;
  logLines: Record<string, unknown>[];
  currentSearchParamsString: string;
  currentPathname: string;
  currentRunRow: Record<string, unknown> | null;
};

function initialFixtureState(): DetailViewFixtureState {
  return {
    currentExecution: buildExecution(),
    rerunVisitIds: [],
    rerunResponse: () => ({ data: fx.currentExecution, error: null }),
    decideCalls: [],
    answerCalls: [],
    conversationStatus: "waiting_for_person",
    conversationEndsWith: "findings",
    extraConversationMessages: [],
    conversationMessageBodies: [],
    createdConversationBodies: [],
    messageVisitId: null,
    messageBody: null,
    messageResponse: defaultMessageResponse,
    routeCalls: [],
    routeResponse: () => ({ data: fx.currentExecution, error: null }),
    currentVersion: buildRunVersion,
    threadResponse: () => ({
      visitId: reviewVisitId,
      nodeId: "review",
      runs: [buildThreadRun()],
    }),
    logLines: [],
    currentSearchParamsString: "",
    currentPathname: "/",
    currentRunRow: null,
  };
}

/**
 * Settable state the mocked API and router read; `setUpDetailViewTests`
 * resets it before every test.
 */
export const fx: DetailViewFixtureState = initialFixtureState();

export function resetFixtureState() {
  Object.assign(fx, initialFixtureState());
}
