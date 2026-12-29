/**
 * Builders for full API response bodies, shared with other workspaces' tests
 * as `@scarn/shared-core/testing`. Each returns a complete generated shape;
 * pass the fields a test cares about as overrides.
 */
export {
  makeDecisionWait,
  makePipelineDefinition,
  makePipelineVersion,
  makePipelineVersionRow,
  makeReplyWait,
  makeRunDetail,
  makeRunVisit,
  makeSentVisitMessage,
  makeStepDefinition,
} from "./run-fixtures";
export {
  makeArtifact,
  makeTaskDetail,
  makeTaskRun,
  makeTaskSummary,
} from "./task-fixtures";
export {
  makeActivityEntry,
  makeComment,
  makeCommentDraft,
  makeProjectTask,
  makeQuestion,
  makeRunListItem,
  makeWorkItemChild,
  makeWorkItemDetail,
  makeWorkItemListItem,
} from "./work-item-fixtures";
