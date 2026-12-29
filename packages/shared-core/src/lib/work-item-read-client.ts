import type { ApiResult } from "./api-result";
import type {
  ProjectTaskPage,
  WorkItemActivityEntry,
  WorkItemBlocks,
  WorkItemChild,
  WorkItemComment,
  WorkItemCommentDraft,
  WorkItemDetail,
  WorkItemRunPage,
  WorkItemListPage,
  WorkItemQuestion,
} from "./work-item-api-types";

/**
 * The slice of the generated `ScarnClient` the `work-items` read commands
 * call. A real client matches it at
 * runtime but not structurally (the generated nullable fields are
 * `unknown`), so the CLI narrows it through
 * `clientView` in `apps/cli/src/lib/api-client-views.ts`.
 */
export type WorkItemReadClient = {
  projects: {
    listProjectWorkItems: (options: {
      path: { projectId: string };
      query: {
        q?: string;
        page?: number;
        pageSize?: number;
        updatedAfter?: string;
        assignee?: string;
        status?: string;
        platform?: string;
        labels?: string[];
        sort?: string;
      };
    }) => Promise<ApiResult<WorkItemListPage>>;
  };
  tasks: {
    listProjectTasks: (options: {
      path: { projectId: string };
      query: { workItemId: string; limit: number };
    }) => Promise<ApiResult<ProjectTaskPage>>;
  };
  workItems: {
    getWorkItem: (options: {
      path: { workItemId: string };
    }) => Promise<ApiResult<WorkItemDetail>>;
    listWorkItemChildren: (options: {
      path: { workItemId: string };
    }) => Promise<ApiResult<WorkItemChild[]>>;
    listWorkItemQuestions: (options: {
      path: { workItemId: string };
    }) => Promise<ApiResult<WorkItemQuestion[]>>;
    listWorkItemActivity: (options: {
      path: { workItemId: string };
    }) => Promise<ApiResult<WorkItemActivityEntry[]>>;
  };
  workItemBlocks: {
    listWorkItemBlocks: (options: {
      query: { workItemId: string };
    }) => Promise<ApiResult<WorkItemBlocks>>;
  };
  workItemComments: {
    listWorkItemComments: (options: {
      query: { workItemId: string };
    }) => Promise<ApiResult<WorkItemComment[]>>;
  };
  workItemCommentDrafts: {
    listPendingCommentDrafts: (options: {
      query: { workItemId: string };
    }) => Promise<ApiResult<WorkItemCommentDraft[]>>;
  };
  pipelineExecutions: {
    listPipelineExecutions: (options: {
      query: {
        projectId: string;
        workItemId: string;
        sort: "newest";
        pageSize: number;
      };
    }) => Promise<ApiResult<WorkItemRunPage>>;
  };
};
