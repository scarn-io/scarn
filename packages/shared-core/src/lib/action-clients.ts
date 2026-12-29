import type { ResponseOf } from "./api-responses";
import type { ApiResult } from "./api-result";
import type { PipelineVersion } from "./pipeline-api-types";
import type { OverrulePreview, OverruleRequest } from "./route-api-types";
import type { RunWithVisits } from "./run-api-types";
import type {
  TaskDetail,
  TaskGrant,
  TaskGrantRequest,
  TaskRunSummary,
} from "./task-api-types";
import type { WorkItemComment, WorkItemQuestion } from "./work-item-api-types";

/**
 * The slices of the generated `ScarnClient` the safe actions call, with the
 * response bodies taken from it (see `./api-responses.ts`).
 */

/**
 * `POST /pipeline-executions/{id}/questions/{questionId}/answer`. `commentId`
 * is the reply on the work item; null on a run with no work item.
 */
export type AnsweredQuestion = ResponseOf<
  "pipelineExecutions",
  "answerQuestion"
>;

/** `POST /pipeline-executions/{id}/visits/{visitId}/messages`. */
export type SentVisitMessage = ResponseOf<
  "pipelineExecutions",
  "sendVisitMessage"
>;

type RunPath = { pipelineExecutionId: string };
type VisitPath = RunPath & { visitId: string };

export type RunActionClient = {
  pipelineExecutions: {
    getPipelineExecution: (options: {
      path: RunPath;
    }) => Promise<ApiResult<RunWithVisits>>;
    rerunPipelineExecutionVisit: (options: {
      path: VisitPath;
    }) => Promise<ApiResult<RunWithVisits>>;
    sendVisitMessage: (options: {
      path: VisitPath;
      body: { body: string };
    }) => Promise<ApiResult<SentVisitMessage>>;
    cancelPipelineExecution: (options: {
      path: RunPath;
    }) => Promise<ApiResult<RunWithVisits>>;
    answerQuestion: (options: {
      path: RunPath & { questionId: string };
      body: { body: string };
    }) => Promise<ApiResult<AnsweredQuestion>>;
    overrulePipelineExecutionRoute: (options: {
      path: VisitPath;
      body: OverruleRequest;
    }) => Promise<ApiResult<RunWithVisits | { preview: OverrulePreview }>>;
  };
  pipelineDefinitions: {
    getPipelineDefinition: (options: {
      path: { pipelineDefinitionId: string };
    }) => Promise<
      ApiResult<ResponseOf<"pipelineDefinitions", "getPipelineDefinition">>
    >;
    listPipelineDefinitionVersions: (options: {
      path: { pipelineDefinitionId: string };
    }) => Promise<
      ApiResult<
        ResponseOf<"pipelineDefinitions", "listPipelineDefinitionVersions">
      >
    >;
    getPipelineDefinitionVersion: (options: {
      path: { pipelineDefinitionId: string; version: number };
    }) => Promise<ApiResult<PipelineVersion>>;
  };
};

export type TaskActionClient = {
  tasks: {
    getTask: (options: {
      path: { taskId: string };
    }) => Promise<ApiResult<TaskDetail>>;
    getTaskRuns: (options: {
      path: { taskId: string };
    }) => Promise<ApiResult<TaskRunSummary[]>>;
    retryTask: (options: {
      path: { taskId: string };
      body: { expectedLatestRunId: string | null };
    }) => Promise<ApiResult<ResponseOf<"tasks", "retryTask">>>;
    cancelTask: (options: {
      path: { taskId: string };
    }) => Promise<ApiResult<ResponseOf<"tasks", "cancelTask">>>;
  };
};

/** `scarn tasks access`: read a Task's grant requests and decide one. */
export type TaskAccessClient = {
  tasks: {
    listTaskGrantRequests: (options: {
      path: { taskId: string };
    }) => Promise<ApiResult<TaskGrantRequest[]>>;
    decideTaskGrantRequest: (options: {
      path: { grantRequestId: string };
      body: { approved: TaskGrant[]; note?: string };
    }) => Promise<ApiResult<unknown>>;
  };
};

export type WorkItemActionClient = {
  workItemComments: {
    createWorkItemComment: (options: {
      body: { workItemId: string; body: string };
    }) => Promise<ApiResult<WorkItemComment>>;
  };
  workItems: {
    listWorkItemQuestions: (options: {
      path: { workItemId: string };
    }) => Promise<ApiResult<WorkItemQuestion[]>>;
  };
  pipelineExecutions: {
    answerQuestion: (options: {
      path: { pipelineExecutionId: string; questionId: string };
      body: { body: string };
    }) => Promise<ApiResult<AnsweredQuestion>>;
  };
};
