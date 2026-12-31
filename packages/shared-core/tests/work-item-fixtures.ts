import type {
  ProjectTaskListItem,
  WorkItemActivityEntry,
  WorkItemChild,
  WorkItemComment,
  WorkItemCommentDraft,
  WorkItemDetail,
  WorkItemRunListItem,
  WorkItemListItem,
  WorkItemQuestion,
} from "../src/lib/work-item-api-types";

export const WORK_ITEM_ID = "0196a000-0000-7000-8000-0000000000aa";
export const PROJECT_ID = "0196a000-0000-7000-8000-000000000001";

export function makeWorkItemDetail(
  overrides: Partial<WorkItemDetail> = {},
): WorkItemDetail {
  return {
    id: WORK_ITEM_ID,
    projectId: PROJECT_ID,
    platform: "github",
    platformKey: "acme/app#7",
    url: "https://github.com/acme/app/issues/7",
    title: "Fix the flaky login test",
    description: "The login test fails on CI about once a day.",
    descriptionVersion: 1,
    sourceCreatedAt: null,
    sourceUpdatedAt: null,
    fields: null,
    labels: ["bug"],
    createdByUserId: "user-1",
    createdByUsername: "ada",
    createdByImage: null,
    assigneeUserId: null,
    parentWorkItemId: null,
    state: "open",
    closeReason: null,
    resolution: null,
    closedAt: null,
    closedByUserId: null,
    closedByTaskId: null,
    spawnedByTaskId: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    ...overrides,
  };
}

export function makeWorkItemListItem(
  overrides: Partial<WorkItemListItem> = {},
): WorkItemListItem {
  return {
    ...makeWorkItemDetail(),
    signalScore: null,
    latestExecutionStatus: "failed",
    awaitingApprovalCount: 0,
    assignee: { userId: "user-1", username: "ada", image: null },
    taskStatusCounts: {
      running: 0,
      queued: 0,
      waitingForPerson: 0,
      waitingOnYou: 0,
      waitingForWork: 0,
      failed: 1,
    },
    ...overrides,
  };
}

export function makeWorkItemChild(
  overrides: Partial<WorkItemChild> = {},
): WorkItemChild {
  return {
    ...makeWorkItemDetail({
      id: "0196a000-0000-7000-8000-0000000000cc",
      platformKey: "acme/app#8",
      title: "Stabilise the session fixture",
      parentWorkItemId: WORK_ITEM_ID,
    }),
    status: "running",
    assignee: null,
    openBlockers: [],
    latestTask: null,
    ...overrides,
  };
}

export function makeQuestion(
  overrides: Partial<WorkItemQuestion> = {},
): WorkItemQuestion {
  return {
    questionId: "0196a000-0000-7000-8000-0000000000dd",
    commentId: "0196a000-0000-7000-8000-0000000000de",
    status: "open",
    pipelineExecutionId: "0196a000-0000-7000-8000-0000000000bb",
    visitId: "0196a000-0000-7000-8000-0000000000df",
    body: "Should the retry live in the fixture or the test?",
    answerBody: null,
    askedAt: "2026-01-02T01:00:00.000Z",
    waitingOnYou: false,
    waitingOn: [],
    ...overrides,
  };
}

export function makeRunListItem(
  overrides: Partial<WorkItemRunListItem> = {},
): WorkItemRunListItem {
  return {
    id: "0196a000-0000-7000-8000-0000000000bb",
    projectId: PROJECT_ID,
    workItemId: WORK_ITEM_ID,
    workItemTitle: "Fix the flaky login test",
    pipelineDefinitionId: "pipeline-def-1",
    pipelineDefinitionVersionId: "pipeline-def-1-v1",
    runStatus: "waiting",
    attemptNumber: 1,
    status: "waiting",
    waitingFor: "reply",
    endNodeId: null,
    error: null,
    triggeredByUserId: null,
    startedBy: { kind: "system" },
    cancelledByUserId: null,
    startedAt: "2026-01-02T00:30:00.000Z",
    completedAt: null,
    createdAt: "2026-01-02T00:30:00.000Z",
    updatedAt: "2026-01-02T00:30:00.000Z",
    openNodeIds: [],
    ...overrides,
  };
}

export function makeProjectTask(
  overrides: Partial<ProjectTaskListItem> = {},
): ProjectTaskListItem {
  return {
    id: "0196a000-0000-7000-8000-0000000000ee",
    projectId: PROJECT_ID,
    kind: "agent",
    name: "Investigate",
    status: "waiting_for_person",
    createdAt: "2026-01-02T00:31:00.000Z",
    updatedAt: "2026-01-02T00:31:00.000Z",
    latestRun: null,
    durationMs: null,
    latest: { kind: "message", text: "Asked where the retry should live." },
    pipelineRun: { name: "triage", number: 3 },
    waitingOnYou: false,
    waitingOn: [],
    conversationId: null,
    workItem: null,
    repoConversation: null,
    startedBy: { kind: "system" },
    scheduledFor: null,
    source: { kind: "prompt", promptPreview: "Investigate" },
    pipelineRunId: "0196a000-0000-7000-8000-0000000000bb",
    nodeId: null,
    ...overrides,
  };
}

export function makeComment(
  overrides: Partial<WorkItemComment> = {},
): WorkItemComment {
  return {
    id: "0196a000-0000-7000-8000-0000000000f1",
    projectId: PROJECT_ID,
    workItemId: WORK_ITEM_ID,
    authorUserId: "user-1",
    authorKind: "user",
    agentSessionId: null,
    sourceNotificationId: null,
    externalCommentId: null,
    externalCommentUrl: null,
    authoredByTaskId: null,
    authorName: "Ada Lovelace",
    parentCommentId: null,
    authorUsername: "ada",
    authorImage: null,
    body: "Seen again on main.",
    isPinned: false,
    createdAt: "2026-01-02T02:00:00.000Z",
    updatedAt: "2026-01-02T02:00:00.000Z",
    ...overrides,
  };
}

export function makeCommentDraft(
  overrides: Partial<WorkItemCommentDraft["notification"]> = {},
): WorkItemCommentDraft {
  return {
    notification: {
      id: "0196a000-0000-7000-8000-0000000000f9",
      projectId: PROJECT_ID,
      workItemId: WORK_ITEM_ID,
      pipelineExecutionId: "0196a000-0000-7000-8000-0000000000bb",
      taskId: "0196a000-0000-7000-8000-0000000000ee",
      agentSessionId: null,
      recipientUserId: null,
      kind: "result_ready",
      audience: "assignee",
      title: "Investigation summary",
      body: "The fixture leaks a session between tests.",
      priority: "normal",
      source: "agent",
      status: "pending",
      payloadJson: null,
      createdAt: "2026-01-02T03:00:00.000Z",
      updatedAt: "2026-01-02T03:00:00.000Z",
      ...overrides,
    },
    lastError: null,
    artifactResolution: null,
  };
}

export function makeActivityEntry(
  overrides: Partial<WorkItemActivityEntry> = {},
): WorkItemActivityEntry {
  return {
    id: "0196a000-0000-7000-8000-0000000000a1",
    workItemId: WORK_ITEM_ID,
    kind: "automation",
    message: "Started triage on this work item.",
    createdAt: "2026-01-02T00:29:00.000Z",
    ...overrides,
  };
}
