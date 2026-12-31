// Runtime values
export {
  managedConnectionUsageSchema,
  type ManagedConnectionUsageContract,
} from "@scarn/core/connections/managed-mcp-connection/contracts/managed-connection-contracts";
export { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
export {
  createWorkItemId,
  parseWorkItemId,
} from "@scarn/core/work-items/work-item/contracts/work-item-id";
export { parseWorkItemCommentId } from "@scarn/core/work-items/work-item-comment/contracts/work-item-comment-id";
export { stepDefinitionSchema } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-contracts";
export {
  pipelineDefinitionListItemSchema,
  pipelineDefinitionSchema,
  pipelineVersionSchema,
  pipelineVersionSummarySchema,
} from "@scarn/core/pipeline-definitions/pipeline-graph/contracts/pipeline-graph-contracts";
export {
  DEFAULT_PIPELINE_EXECUTIONS_PAGE_SIZE,
  MAX_PIPELINE_EXECUTIONS_PAGE_SIZE,
  pipelineExecutionSchema,
  pipelineExecutionSortValues,
  pipelineExecutionSummarySchema,
  paginatedPipelineExecutionSummariesSchema,
  pipelineExecutionDisplayStatusValues,
  nodeVisitSchema,
  laneGroupSchema,
  laneSchema,
  visitThreadSchema,
  workItemDecisionWaitSchema,
} from "@scarn/core/pipeline-executions/pipeline-run/contracts/pipeline-run-contracts";
export {
  artifactSchema,
  artifactDownloadUrlSchema,
  projectArtifactSchema,
  projectArtifactDetailSchema,
  listProjectArtifactsResponseSchema,
  deleteProjectArtifactsInputSchema,
  artifactBundleSchema,
  artifactBundleStatusSchema,
  listArtifactBundlesResponseSchema,
  projectArtifactBundleDetailSchema,
} from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
export {
  artifactShareSchema,
  artifactShareStatusSchema,
  artifactShareCreatedViaSchema,
  artifactShareUnavailableReasonSchema,
  artifactPreviewSchema,
  projectArtifactShareSchema,
  listProjectArtifactSharesResponseSchema,
} from "@scarn/core/tasks/artifact-share/contracts/artifact-share-contracts";
export { artifactFailureSchema } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-failure-contracts";
export {
  taskRunSchema,
  taskRunSummarySchema,
} from "@scarn/core/tasks/task-run/contracts/task-run-contracts";
export {
  conversationSchema,
  workItemConversationSchema,
  projectConversationsPageSchema,
  DEFAULT_PROJECT_CONVERSATIONS_LIMIT,
  MAX_PROJECT_CONVERSATIONS_LIMIT,
} from "@scarn/core/conversations/conversation/contracts/conversation-contracts";
export {
  REPO_CONVERSATION_PREVIEW_LENGTH,
  SHORT_COMMIT_LENGTH,
} from "@scarn/core/conversations/conversation/domain/repo-conversation-state";
export { repoConversationStateValues } from "@scarn/core/conversations/conversation/contracts/repo-conversation-state-values";
export { CONVERSATION_MESSAGE_BODY_MAX_LENGTH } from "@scarn/core/conversations/conversation/contracts/conversation-message-terms";
export { CONVERSATION_MESSAGE_QUOTE_TEXT_MAX_LENGTH } from "@scarn/core/conversations/conversation/contracts/conversation-message-terms";
export { CHILD_WORK_ITEM_STATUSES } from "@scarn/core/work-items/work-item/contracts/child-work-item-status";
export { MAX_WORK_ITEM_STATUS_IDS } from "@scarn/core/work-items/work-item/contracts/child-work-item-contracts";
export { WORK_ITEM_FIELD_FILTER_PREFIX } from "@scarn/core/work-items/work-item/contracts/work-item-contracts";
export { formatProjectPermission } from "@scarn/core/projects/project/contracts/project-permission-labels";
export { PROJECT_ROLES } from "@scarn/core/projects/project/contracts/project-role";

// Types only — erased at compile time, never bundled by webpack
export type {
  ProjectRole,
  ProjectRoleDefinition,
} from "@scarn/core/projects/project/contracts/project-role";
export type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
export type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";
export type {
  ProjectContract,
  ProjectMemberContract,
  ProjectMembershipContract,
} from "@scarn/core/projects/project/contracts/project-contracts";
export type { ProjectSetupStatusContract } from "@scarn/core/projects/project/contracts/project-setup-status-contracts";
export type {
  WorkItemContract,
  WorkItemListItemContract,
  WorkItemAgentFilter,
  WorkItemAssigneeContract,
  WorkItemTaskStatusCounts,
  PaginatedWorkItemsContract,
  WorkItemFieldOptionContract,
} from "@scarn/core/work-items/work-item/contracts/work-item-contracts";
export type {
  ChildWorkItemContract,
  ChildWorkItemLatestTaskContract,
  WorkItemStatusSummaryContract,
} from "@scarn/core/work-items/work-item/contracts/child-work-item-contracts";
export type { ChildWorkItemStatus } from "@scarn/core/work-items/work-item/contracts/child-work-item-status";
export type { WorkItemCommentContract } from "@scarn/core/work-items/work-item-comment/contracts/work-item-comment-contracts";
export type {
  SetupCodeContract,
  SetupContract,
  SetupKeyContract,
  SetupOwnerContract,
} from "@scarn/core/pipeline-definitions/setup/contracts/setup-contracts";
export type {
  PipelineDefinitionContract,
  PipelineDefinitionListItemContract,
  PipelineVersionContract,
  PipelineVersionSummaryContract,
  PinnedStepContract,
} from "@scarn/core/pipeline-definitions/pipeline-graph/contracts/pipeline-graph-contracts";
export type { PipelineRunStatus } from "@scarn/core/pipeline-executions/pipeline-run/contracts/pipeline-run-status";
export type {
  PipelineExecutionContract,
  PipelineExecutionDisplayStatus,
  PipelineExecutionSort,
  PipelineExecutionSummaryContract,
  PaginatedPipelineExecutionSummariesContract,
  NodeVisitContract,
  RunAttemptContract,
  VisitTaskContract,
  LaneGroupContract,
  LaneContract,
  VisitThreadContract,
  VisitQuestionContract,
  WaitFor,
  WorkItemDecisionWaitContract,
  WorkItemQuestionContract,
} from "@scarn/core/pipeline-executions/pipeline-run/contracts/pipeline-run-contracts";
export type {
  TaskRunContract,
  TaskRunSummaryContract,
} from "@scarn/core/tasks/task-run/contracts/task-run-contracts";
export type {
  DisconnectManagedConnectionResponse,
  ManagedConnectionAccountContract,
  ManagedConnectionCandidateContract,
  ManagedConnectionContract,
  ManagedConnectionPresetContract,
  ManagedConnectionToolsContract,
  ManagedOAuthCallbackError,
} from "@scarn/core/connections/managed-mcp-connection/contracts/managed-connection-contracts";
export type {
  ProjectConnectorConnectionContract,
  ProjectConnectorContract,
  ProjectConnectorMethodContract,
  ProjectConnectorOptionContract,
} from "@scarn/core/connections/managed-mcp-connection/contracts/project-connector-contracts";
export type {
  ConnectorDefinitionChangeContract,
  ConnectorDefinitionCopyContract,
} from "@scarn/core/connections/managed-mcp-connection/contracts/connector-definition-change-contracts";
export type {
  ProjectSecretUsageContract,
  ProjectSecretUserContract,
} from "@scarn/core/connections/managed-mcp-connection/contracts/project-secret-usage-contracts";
export type {
  ManagedKeyConnectionContract,
  SaveManagedKeyConnectionInput,
} from "@scarn/core/connections/managed-mcp-connection/contracts/managed-key-connection-contracts";
export type {
  CustomKeyConnectionContract,
  SaveCustomKeyConnectionInput,
} from "@scarn/core/connections/managed-mcp-connection/contracts/custom-key-connection-contracts";
export type {
  CallHttpConnectionToolInput,
  HttpConnectionContract,
  HttpConnectionToolResultContract,
  SaveHttpConnectionInput,
} from "@scarn/core/connections/managed-mcp-connection/contracts/http-connection-contracts";
export type {
  FetchOpenApiSpecInput,
  OpenApiSpecTextContract,
} from "@scarn/core/connections/managed-mcp-connection/contracts/openapi-fetch-contracts";
export type {
  RetryTaskInput,
  RetriedTaskContract,
} from "@scarn/core/tasks/task/contracts/task-contracts";
export type {
  ArtifactContract,
  ArtifactDownloadUrlContract,
  ProjectArtifactContract,
  ProjectArtifactDetailContract,
  ProjectArtifactStatus,
  ListProjectArtifactsResponse,
  ArtifactBundleContract,
  ProjectArtifactBundleDetailContract,
} from "@scarn/core/tasks/task-artifact/contracts/task-artifact-contracts";
export type {
  StoreEntryContract,
  StoreEntryPageContract,
  StoreNamespaceSummaryContract,
  StoreUsageContract,
} from "@scarn/core/store/store-entry/contracts/store-entry-contracts";
export type {
  FileUploadContract,
  MovedProjectFilesContract,
  DeletedProjectFilesContract,
  ProjectFileContract,
  ProjectFileDownloadUrlContract,
  ProjectFilesUsageContract,
  ProjectFolderEntryContract,
} from "@scarn/core/files/project-file/contracts/project-file-contracts";
export type { RunOutputsEntryContract } from "@scarn/core/files/run-outputs/contracts/run-outputs-contracts";
export type { FilesSearchHitContract } from "@scarn/core/files/search/contracts/files-search-contracts";
export type {
  ProjectFolderPageResponse,
  RunOutputsPageResponse,
} from "./http/routes/files-route-helpers";
export type {
  ArtifactShareContract,
  ArtifactPreviewContract,
  ProjectArtifactShareContract,
  ListProjectArtifactSharesResponse,
} from "@scarn/core/tasks/artifact-share/contracts/artifact-share-contracts";
export type {
  ArtifactShareStatus,
  ArtifactShareCreatedVia,
} from "@scarn/core/tasks/artifact-share/contracts/artifact-share-terms";
export type { ArtifactBundleStatus } from "@scarn/core/tasks/task-artifact/contracts/artifact-bundle-status";
export type { ArtifactFailureContract } from "@scarn/core/tasks/task-artifact/contracts/task-artifact-failure-contracts";
export type { StepDefinitionContract } from "@scarn/core/pipeline-definitions/step-definition/contracts/step-definition-contracts";
export type {
  AutomationContract,
  AutomationListItemContract,
  AutomationScheduleSummaryContract,
  RunAutomationScheduleResult,
  WorkItemAutomationContract,
} from "@scarn/core/pipeline-definitions/automation/contracts/automation-contracts";
export type {
  UserNotificationContract,
  UserNotificationWithDeliveriesContract,
  UserNotificationKind,
  NotificationPriority,
  NotificationAudience,
  NotificationSource,
  UserNotificationStatus,
  PendingCommentDraftContract,
  CommentDraftArtifactResolutionContract,
} from "@scarn/core/notifications/user-notification/contracts/user-notification-contracts";
export type {
  NotificationDeliveryContract,
  NotificationChannel,
  NotificationDeliveryStatus,
} from "@scarn/core/notifications/notification-delivery/contracts/notification-delivery-contracts";
export {
  userNotificationKindSchema,
  notificationPrioritySchema,
} from "@scarn/core/notifications/user-notification/contracts/user-notification-contracts";
export { notificationChannelSchema } from "@scarn/core/notifications/notification-delivery/contracts/notification-delivery-contracts";
export type {
  ConversationCapabilities,
  ConversationContextContract,
  ConversationContract,
  ConversationCreatorContract,
  ConversationErrorContract,
  ConversationLatestRunContract,
  ConversationMessageContract,
  ConversationTaskContract,
  CreateRepoConversationBody,
  ProjectConversationSummaryContract,
  ProjectConversationsPageContract,
  RetryRepoConversationBody,
  WorkItemConversationContract,
} from "@scarn/core/conversations/conversation/contracts/conversation-contracts";
export type { RepoConversationState } from "@scarn/core/conversations/conversation/contracts/repo-conversation-state-values";
export type {
  LogLineContract,
  TaskLogStream,
  ReadTaskLogsResult,
  TaskLogArchiveContract,
  ConversationEvent,
  ConversationRole,
  ConversationToolStatus,
} from "@scarn/core/tasks/task-log/contracts/task-log-contracts";
export { conversationEventSchema } from "@scarn/core/tasks/task-log/contracts/task-log-contracts";
export type {
  UsageMeterContract,
  UsageLimitsContract,
} from "@scarn/core/billing/usage-meter/contracts/usage-meter-contracts";
export type {
  IssueTrackerProjectIntegrationContract,
  SlackProjectIntegrationContract,
} from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
