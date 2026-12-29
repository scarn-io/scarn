import type { ResponseItemOf, ResponseOf } from "./api-responses";

/**
 * The work-item response bodies the `work-items` commands render, taken from
 * the generated `ScarnClient` (see `./api-responses.ts`).
 */

/** `GET /work-items/{id}`. */
export type WorkItemDetail = ResponseOf<"workItems", "getWorkItem">;

export type WorkItemPlatform = WorkItemDetail["platform"];

/** `GET /projects/{id}/work-items`. */
export type WorkItemListPage = ResponseOf<"projects", "listProjectWorkItems">;

export type WorkItemListItem = WorkItemListPage["items"][number];

export type WorkItemAssignee = NonNullable<WorkItemListItem["assignee"]>;

/** `GET /work-items/{id}/children`. */
export type WorkItemChild = ResponseItemOf<"workItems", "listWorkItemChildren">;

/** `GET /work-item-blocks?workItemId=`. */
export type WorkItemBlocks = ResponseOf<"workItemBlocks", "listWorkItemBlocks">;

export type WorkItemBlock = WorkItemBlocks["blockedBy"][number];

export type WorkItemQuestion = ResponseItemOf<
  "workItems",
  "listWorkItemQuestions"
>;

/** `GET /pipeline-executions?workItemId=`. */
export type WorkItemRunPage = ResponseOf<
  "pipelineExecutions",
  "listPipelineExecutions"
>;

export type WorkItemRunListItem = WorkItemRunPage["items"][number];

/** `GET /projects/{id}/tasks?workItemId=`. */
export type ProjectTaskPage = ResponseOf<"tasks", "listProjectTasks">;

export type ProjectTaskListItem = ProjectTaskPage["tasks"][number];

export type ProjectTaskStatus = ProjectTaskListItem["status"];

export type WorkItemComment = ResponseItemOf<
  "workItemComments",
  "listWorkItemComments"
>;

export type WorkItemCommentDraft = ResponseItemOf<
  "workItemCommentDrafts",
  "listPendingCommentDrafts"
>;

export type WorkItemActivityEntry = ResponseItemOf<
  "workItems",
  "listWorkItemActivity"
>;
