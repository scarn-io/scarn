import type {
  PipelineDefinitionWithVersion,
  PipelineVersion,
  StepDefinitionSummary,
} from "../src/lib/pipeline-api-types";
import type { ResponseItemOf, ResponseOf } from "../src/lib/api-responses";
import type { RunDetail, RunVisit } from "../src/lib/run-api-types";
import type {
  InboxDecisionWait,
  InboxReplyWait,
} from "../src/lib/inbox-api-types";

const PROJECT_ID = "0196a000-0000-7000-8000-000000000001";
const PIPELINE_ID = "0196a000-0000-7000-8000-0000000000d1";
const RUN_ID = "0196a000-0000-7000-8000-0000000000bb";
const CREATED_AT = "2026-01-02T00:00:00.000Z";

export function makeRunVisit(overrides: Partial<RunVisit> = {}): RunVisit {
  return {
    id: "visit-1",
    nodeId: "build",
    nodeKind: "step",
    laneId: null,
    fromVisitId: null,
    fromLaneGroupId: null,
    transition: { kind: "start", index: 0 },
    routing: null,
    status: "succeeded",
    attemptNumber: 1,
    supersededInAttempt: null,
    statusBeforeSuperseded: null,
    waitFor: null,
    actions: null,
    input: {},
    result: null,
    resultTaskId: null,
    error: null,
    tasks: [],
    questions: [],
    conversationId: null,
    createdByUserId: null,
    resolvedByUserId: null,
    resolvedAt: null,
    createdAt: CREATED_AT,
    completedAt: null,
    ...overrides,
  };
}

export function makeRunDetail(overrides: Partial<RunDetail> = {}): RunDetail {
  return {
    id: RUN_ID,
    projectId: PROJECT_ID,
    workItemId: null,
    workItemTitle: null,
    pipelineDefinitionId: PIPELINE_ID,
    pipelineDefinitionVersionId: "pipeline-version-1",
    runStatus: "succeeded",
    attemptNumber: 1,
    status: "succeeded",
    waitingFor: null,
    endNodeId: null,
    error: null,
    triggeredByUserId: null,
    startedBy: { kind: "system" },
    cancelledByUserId: null,
    startedAt: CREATED_AT,
    completedAt: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    input: {},
    output: null,
    attempts: [],
    visits: [],
    laneGroups: [],
    lanes: [],
    ...overrides,
  };
}

export function makePipelineVersion(
  overrides: Partial<PipelineVersion> = {},
): PipelineVersion {
  return {
    id: "pipeline-version-1",
    pipelineDefinitionId: PIPELINE_ID,
    version: 1,
    schemaVersion: 1,
    contentHash: "abcdef0123456789",
    definition: {},
    steps: [],
    origin: "cli",
    createdByUserId: null,
    gitCommit: null,
    gitBranch: null,
    createdAt: CREATED_AT,
    ...overrides,
  };
}

export type PipelineVersionRow = ResponseItemOf<
  "pipelineDefinitions",
  "listPipelineDefinitionVersions"
>;

/** A row of `GET /pipeline-definitions/{id}/versions`: a version without its document. */
export function makePipelineVersionRow(
  overrides: Partial<PipelineVersionRow> = {},
): PipelineVersionRow {
  return {
    id: "pipeline-version-1",
    pipelineDefinitionId: PIPELINE_ID,
    version: 1,
    schemaVersion: 1,
    contentHash: "abcdef0123456789",
    origin: "cli",
    createdByUserId: null,
    gitCommit: null,
    gitBranch: null,
    createdAt: CREATED_AT,
    ...overrides,
  };
}

export function makePipelineDefinition(
  overrides: Partial<PipelineDefinitionWithVersion> = {},
): PipelineDefinitionWithVersion {
  return {
    id: PIPELINE_ID,
    projectId: PROJECT_ID,
    key: "ship-it",
    name: "Ship it",
    archivedAt: null,
    currentVersion: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    setup: null,
    ...overrides,
  };
}

export function makeStepDefinition(
  overrides: Partial<StepDefinitionSummary> = {},
): StepDefinitionSummary {
  return {
    id: "0196a000-0000-7000-8000-0000000000e1",
    projectId: PROJECT_ID,
    key: "build",
    name: "Build",
    description: null,
    prompt: null,
    version: 1,
    kind: "user_defined",
    entrypointJson: null,
    toolCallJson: null,
    environment: null,
    inputSchemaJson: {},
    resultSchemaJson: null,
    errors: [],
    retry: [],
    grants: [],
    maxTurns: null,
    concurrency: null,
    concurrencyGroups: [],
    logs: { archive: "on-failure" },
    grantRequests: false,
    saveOutputs: [],
    opencodeMcpJson: null,
    healthChecksJson: null,
    repo: { mode: "readOnly", gitCredentials: "auto", baseBranch: null },
    status: "active",
    origin: "cli",
    createdByUserId: null,
    gitCommit: null,
    gitBranch: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

export type SentVisitMessage = ResponseOf<
  "pipelineExecutions",
  "sendVisitMessage"
>;

export function makeSentVisitMessage(
  overrides: Partial<SentVisitMessage["message"]> = {},
): SentVisitMessage {
  return {
    message: {
      id: "message-1",
      authorKind: "person",
      authorName: null,
      taskRunId: null,
      kind: "steer",
      quoteText: null,
      body: "",
      createdAt: CREATED_AT,
      ...overrides,
    },
    updatedAt: CREATED_AT,
  };
}

const waitBase = {
  pipelineExecutionId: RUN_ID,
  visitId: "visit-1",
  nodeId: "build",
  pipelineName: "Ship it",
  workItem: null,
  askedAt: CREATED_AT,
  waitingOn: [],
};

export function makeReplyWait(
  overrides: Partial<InboxReplyWait> = {},
): InboxReplyWait {
  return {
    ...waitBase,
    kind: "reply",
    questionId: "question-1",
    commentId: null,
    body: "",
    ...overrides,
  };
}

export function makeDecisionWait(
  overrides: Partial<InboxDecisionWait> = {},
): InboxDecisionWait {
  return {
    ...waitBase,
    kind: "decision",
    title: null,
    actions: [],
    ...overrides,
  };
}
