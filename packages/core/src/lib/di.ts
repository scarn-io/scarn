/* eslint-disable max-lines */
import { resolvePublicUrls } from "./public-urls";
import { systemTimeProvider, type TimeProvider } from "./time-provider";
import { DrizzleWorkItemRepo } from "@scarn/core/work-items/work-item/infra/drizzle-work-item-repo";
import { DrizzleWorkItemTitleReader } from "@scarn/core/work-items/work-item/infra/drizzle-work-item-title-reader";
import { DrizzleChildWorkItemReader } from "@scarn/core/work-items/work-item/infra/drizzle-child-work-item-reader";
import { DrizzleWorkItemCommentRepo } from "@scarn/core/work-items/work-item-comment/infra/drizzle-work-item-comment-repo";
import { DrizzleStoreEntryRepo } from "@scarn/core/store/store-entry/infra/drizzle-store-entry-repo";
import { DrizzleProjectFileRepo } from "@scarn/core/files/project-file/infra/drizzle-project-file-repo";
import { DrizzleProjectFileUploadRepo } from "@scarn/core/files/project-file/infra/drizzle-project-file-upload-repo";
import { DrizzleFilesSearchRepo } from "@scarn/core/files/search/infra/drizzle-files-search-repo";
import { DrizzleFileContentIndexRepo } from "@scarn/core/files/search/infra/drizzle-file-content-index-repo";
import { createFileContentIndexOutboxHandler } from "@scarn/core/files/search/infra/file-content-index-outbox-handler";
import { RequestFileContentIndexOnFileWritten } from "@scarn/core/files/search/application/index-file-content";
import type { FileContentIndexRepo } from "@scarn/core/files/search/application/file-content-index-repo";
import { PROJECT_FILE_WRITTEN_DOMAIN_EVENT_TYPE } from "@scarn/core/files/project-file/domain/project-file-written.domain-event";
import { DrizzleRunOutputsRepo } from "@scarn/core/files/run-outputs/infra/drizzle-run-outputs-repo";
import { DrizzleWorkItemBlockRepo } from "@scarn/core/work-items/work-item-block/infra/drizzle-work-item-block-repo";
import { DrizzleGithubRelationshipPendingRefRepo } from "@scarn/core/integrations/github-ingest/infra/drizzle-github-relationship-pending-ref-repo";
import { DrizzleProjectRepo } from "@scarn/core/projects/project/infra/drizzle-project-repo";
import { DrizzleStepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/infra/drizzle-step-definition-repo";
import { DrizzleEnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/infra/drizzle-environment-repo";
import { DrizzleConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/infra/drizzle-concurrency-group-repo";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { WorkItemAutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/work-item-automation-repo";
import { DrizzleAutomationRepo } from "@scarn/core/pipeline-definitions/automation/infra/drizzle-automation-repo";
import type { AutomationScheduleRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-schedule-repo";
import { DrizzleAutomationScheduleRepo } from "@scarn/core/pipeline-definitions/automation/infra/drizzle-automation-schedule-repo";
import { DrizzleAutomationEventRuleRepo } from "@scarn/core/pipeline-definitions/automation/infra/drizzle-automation-event-rule-repo";
import type { AutomationEventRuleRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-event-rule-repo";
import { DrizzleWorkItemAutomationRepo } from "@scarn/core/pipeline-definitions/automation/infra/drizzle-work-item-automation-repo";
import { DrizzleTaskRunRepo } from "@scarn/core/tasks/task-run/infra/drizzle-task-run-repo";
import { DrizzleTaskRepo } from "@scarn/core/tasks/task/infra/drizzle-task-repo";
import { DrizzleGrantRequestRepo } from "@scarn/core/tasks/grant-request/infra/drizzle-grant-request-repo";
import { DrizzleMachineRepo } from "@scarn/core/machines/machine/infra/drizzle-machine-repo";
import type { MachineRepo } from "@scarn/core/machines/machine/application/machine-repo";
import { DrizzleTaskSummaryReader } from "@scarn/core/tasks/task/infra/drizzle-task-summary-reader";
import type { TaskSummaryReader } from "@scarn/core/tasks/task/application/task-summary-reader";
import type { UserNotificationRepo } from "@scarn/core/notifications/user-notification/application/user-notification-repo";
import { DrizzleUserNotificationRepo } from "@scarn/core/notifications/user-notification/infra/drizzle-user-notification-repo";
import type { NotificationDeliveryRepo } from "@scarn/core/notifications/notification-delivery/application/notification-delivery-repo";
import { DrizzleNotificationDeliveryRepo } from "@scarn/core/notifications/notification-delivery/infra/drizzle-notification-delivery-repo";
import type { NotificationProvenanceReader } from "@scarn/core/notifications/user-notification/application/notification-provenance-reader";
import { DrizzleNotificationProvenanceReader } from "@scarn/core/notifications/user-notification/infra/drizzle-notification-provenance-reader";
import type { CommentArtifactReader } from "@scarn/core/notifications/comment-artifacts/application/comment-artifact-reader";
import { DrizzleCommentArtifactReader } from "@scarn/core/notifications/comment-artifacts/infra/drizzle-comment-artifact-reader";
import type { NotificationChannelAdapterRegistry } from "@scarn/core/notifications/notification-delivery/application/notification-channel-adapter";
import { DefaultNotificationChannelAdapterRegistry } from "@scarn/core/notifications/notification-delivery/infra/notification-channel-adapter-registry";
import type { GitHubInstallationRepo } from "@scarn/core/integrations/github-installation/application/github-installation-repo";
import { DrizzleGitHubInstallationRepo } from "@scarn/core/integrations/github-installation/infra/drizzle-github-installation-repo";
import type { SlackWebApi } from "@scarn/core/integrations/slack-api/application/slack-web-api";
import { FetchSlackWebApi } from "@scarn/core/integrations/slack-api/infra/slack-web-api";
import type {
  SlackInstallationRepo,
  SlackInstallStateNonceStore,
} from "@scarn/core/integrations/slack-installation/application/slack-installation-repo";
import {
  DrizzleSlackInstallationRepo,
  DrizzleSlackInstallStateNonceStore,
} from "@scarn/core/integrations/slack-installation/infra/drizzle-slack-installation-repo";
import { CipherSlackBotTokens } from "@scarn/core/integrations/slack-installation/infra/cipher-slack-bot-tokens";
import type { InboundEventRepo } from "@scarn/core/integrations/inbound-events/application/inbound-event-repo";
import { DrizzleInboundEventRepo } from "@scarn/core/integrations/inbound-events/infra/drizzle-inbound-event-repo";
import type { SlackMentionHandler } from "@scarn/core/integrations/slack-events/application/slack-mention-handler";
import {
  createStartPipelineSlackMentionHandler,
  type StartPipelineFromSlackMentionDeps,
} from "@scarn/core/integrations/slack-events/application/start-pipeline-from-slack-mention";
import type { SlackDirectory } from "@scarn/core/integrations/slack-events/application/slack-directory";
import type { SlackThreadRepo } from "@scarn/core/integrations/slack-events/application/slack-thread-repo";
import { slackRunEndedPort } from "@scarn/core/integrations/slack-events/application/enqueue-slack-run-reply";
import { CachedSlackDirectory } from "@scarn/core/integrations/slack-events/infra/cached-slack-directory";
import { DrizzleSlackThreadRepo } from "@scarn/core/integrations/slack-events/infra/drizzle-slack-thread-repo";
import {
  createSlackMessageOutboxHandler,
  type SlackMessageOutboxDeps,
} from "@scarn/core/integrations/slack-events/infra/slack-message-outbox-handler";
import { DrizzleSlackReplyReader } from "@scarn/core/integrations/slack-events/infra/drizzle-slack-reply-reader";
import type { SlackAppCredentials } from "@scarn/core/integrations/slack-installation/domain/slack-app-scopes";
import type { ProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/application/project-integration-repo";
import { DrizzleProjectIntegrationRepo } from "@scarn/core/integrations/project-integration/infra/drizzle-project-integration-repo";
import type { ProjectInviteRepo } from "@scarn/core/projects/project-invite/application/project-invite-repo";
import { DrizzleProjectInviteRepo } from "@scarn/core/projects/project-invite/infra/drizzle-project-invite-repo";
import type { OrgRepo } from "@scarn/core/organizations/organization/application/org-repo";
import { DrizzleOrgRepo } from "@scarn/core/organizations/organization/infra/drizzle-org-repo";
import type { UsernameReader } from "@scarn/core/organizations/organization/application/username-reader";
import { DrizzleUsernameReader } from "@scarn/core/organizations/organization/infra/drizzle-username-reader";
import type { CommentTaskNameReader } from "@scarn/core/work-items/work-item-comment/application/comment-task-name-reader";
import { DrizzleCommentTaskNameReader } from "@scarn/core/work-items/work-item-comment/infra/drizzle-comment-task-name-reader";
import type { UsageMeterRepo } from "@scarn/core/billing/usage-meter/application/usage-meter-repo";
import { DrizzleUsageMeterRepo } from "@scarn/core/billing/usage-meter/infra/drizzle-usage-meter-repo";
import type { StorageUsageReader } from "@scarn/core/billing/usage-meter/application/storage-usage-reader";
import { DrizzleStorageUsageReader } from "@scarn/core/billing/usage-meter/infra/drizzle-storage-usage-reader";
import { RecordUsageOnLogArchived } from "@scarn/core/billing/usage-meter/application/record-usage-on-log-archived";
import { RecordUsageOnLogArchiveRetrieved } from "@scarn/core/billing/usage-meter/application/record-usage-on-log-archive-retrieved";
import { RecordUsageOnArtifactStored } from "@scarn/core/billing/usage-meter/application/record-usage-on-artifact-stored";
import { RecordUsageOnArtifactDeleted } from "@scarn/core/billing/usage-meter/application/record-usage-on-artifact-deleted";
import { RecordUsageOnSessionSaved } from "@scarn/core/billing/usage-meter/application/record-usage-on-session-saved";
import { RecordUsageOnSessionsReleased } from "@scarn/core/billing/usage-meter/application/record-usage-on-sessions-released";
import { SESSION_SAVED_DOMAIN_EVENT_TYPE } from "@scarn/core/tasks/task-run/domain/session-saved.domain-event";
import { SESSIONS_RELEASED_DOMAIN_EVENT_TYPE } from "@scarn/core/tasks/task-run/domain/sessions-released.domain-event";
import { LOG_ARCHIVED_DOMAIN_EVENT_TYPE } from "@scarn/core/tasks/task-log/domain/log-archived.domain-event";
import { LOG_ARCHIVE_RETRIEVED_DOMAIN_EVENT_TYPE } from "@scarn/core/tasks/task-log/domain/log-archive-retrieved.domain-event";
import { ARTIFACT_STORED_DOMAIN_EVENT_TYPE } from "@scarn/core/tasks/task-artifact/domain/artifact-stored.domain-event";
import { ARTIFACT_DELETED_DOMAIN_EVENT_TYPE } from "@scarn/core/tasks/task-artifact/domain/artifact-deleted.domain-event";
import type {
  LogFeedConnectionConfig,
  LogFeedStore,
} from "@scarn/core/tasks/task-log/application/log-feed-store";
import {
  createLogFeedStoreFromEnv,
  resolveLogFeedConnectionFromEnv,
} from "@scarn/core/tasks/task-log/infra/durable-object-log-feed-store";
import type { StorageSweepRepo } from "@scarn/core/tasks/storage-sweep/application/storage-sweep-repo";
import { DrizzleStorageSweepRepo } from "@scarn/core/tasks/storage-sweep/infra/drizzle-storage-sweep-repo";
import type { ObjectStore } from "@scarn/core/artifacts/object-store";
import {
  LazyS3ObjectStore,
  isS3ObjectStoreConfigured,
} from "@scarn/core/artifacts/infra/s3-object-store";
import { pipelineTaskPipelineRunPort } from "@scarn/core/pipeline-executions/pipeline-run/application/task-pipeline-run-port";
import { promoteHeldRunsPort } from "@scarn/core/pipeline-executions/pipeline-run/application/promote-held-runs";
import {
  composeRunEndedPorts,
  type PipelineRunEndedPort,
} from "@scarn/core/pipeline-executions/pipeline-run/application/pipeline-run-ended-port";
import type { CreateUserNotificationsDeps } from "@scarn/core/notifications/user-notification/application/create-user-notifications-from-task-result";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { WorkItemRepo } from "@scarn/core/work-items/work-item/application/work-item-repo";
import type { WorkItemTitleReader } from "@scarn/core/work-items/work-item/application/work-item-title-reader";
import type { ChildWorkItemReader } from "@scarn/core/work-items/work-item/application/child-work-item-reader";
import type { WorkItemCommentRepo } from "@scarn/core/work-items/work-item-comment/application/work-item-comment-repo";
import type { StoreEntryRepo } from "@scarn/core/store/store-entry/application/store-entry-repo";
import type { ProjectFileRepo } from "@scarn/core/files/project-file/application/project-file-repo";
import type { ProjectFileUploadRepo } from "@scarn/core/files/project-file/application/project-file-upload-repo";
import type { FilesSearchRepo } from "@scarn/core/files/search/application/files-search-repo";
import type { RunOutputsRepo } from "@scarn/core/files/run-outputs/application/run-outputs-repo";
import type { WorkItemBlockRepo } from "@scarn/core/work-items/work-item-block/application/work-item-block-repo";
import type { WorkItemEventsPort } from "@scarn/core/work-items/work-item/application/work-item-events-port";
import { AutomationRunner } from "@scarn/core/pipeline-definitions/automation/application/automation-runner";
import { TaskGroup } from "@scarn/core/tasks/task/application/task-group";
import type { StandaloneConversationTurnRepo } from "@scarn/core/conversations/conversation/application/standalone-conversation-turn-repo";
import { DrizzleStandaloneConversationTurnRepo } from "@scarn/core/conversations/conversation/infra/drizzle-standalone-conversation-turn-repo";
import type { GithubRelationshipPendingRefRepo } from "@scarn/core/integrations/github-ingest/application/github-relationship-pending-ref-repo";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { EnvironmentRepo } from "@scarn/core/pipeline-definitions/environment/application/environment-repo";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import type { GrantRequestRepo } from "@scarn/core/tasks/grant-request/application/grant-request-repo";
import type { ArtifactRepo } from "@scarn/core/tasks/task-artifact/application/artifact-repo";
import { DrizzleArtifactRepo } from "@scarn/core/tasks/task-artifact/infra/drizzle-artifact-repo";
import type { ArtifactBundleRepo } from "@scarn/core/tasks/task-artifact/application/artifact-bundle-repo";
import { DrizzleArtifactBundleRepo } from "@scarn/core/tasks/task-artifact/infra/drizzle-artifact-bundle-repo";
import {
  resolveArtifactBundleLimits,
  type ArtifactBundleLimits,
} from "@scarn/core/tasks/task-artifact/domain/artifact-bundle";
import type { ArtifactShareRepo } from "@scarn/core/tasks/artifact-share/application/artifact-share-repo";
import { DrizzleArtifactShareRepo } from "@scarn/core/tasks/artifact-share/infra/drizzle-artifact-share-repo";
import {
  applyContentOriginIsolationCheck,
  resolveArtifactSharingConfig,
  type ArtifactSharingConfig,
} from "@scarn/core/tasks/artifact-share/domain/artifact-sharing-config";
import type { ContentRateLimiter } from "@scarn/core/tasks/artifact-share/application/content-rate-limiter";
import { InMemoryContentRateLimiter } from "@scarn/core/tasks/artifact-share/infra/in-memory-content-rate-limiter";
import type { ArtifactFailureRepo } from "@scarn/core/tasks/task-artifact/application/artifact-failure-repo";
import { DrizzleArtifactFailureRepo } from "@scarn/core/tasks/task-artifact/infra/drizzle-artifact-failure-repo";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import { DrizzlePipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/infra/drizzle-pipeline-graph-repo";
import type { PipelineGraphVersionRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-version-repo";
import { DrizzlePipelineGraphVersionRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/infra/drizzle-pipeline-graph-version-repo";
import type { BuilderDraftRepo } from "@scarn/core/pipeline-definitions/builder/application/builder-draft-repo";
import { DrizzleBuilderDraftRepo } from "@scarn/core/pipeline-definitions/builder/infra/drizzle-builder-draft-repo";
import type { BuilderLibraryPickRepo } from "@scarn/core/pipeline-definitions/builder/application/builder-library-pick-repo";
import { DrizzleBuilderLibraryPickRepo } from "@scarn/core/pipeline-definitions/builder/infra/drizzle-builder-library-pick-repo";
import type { SetupRepo } from "@scarn/core/pipeline-definitions/setup/application/setup-repo";
import { DrizzleSetupRepo } from "@scarn/core/pipeline-definitions/setup/infra/drizzle-setup-repo";
import type { LibraryPackageInfo } from "@scarn/core/pipeline-definitions/setup/application/library-package-info";
import { bundledLibraryPackageInfo } from "@scarn/core/pipeline-definitions/setup/infra/bundled-library-package-info";
import type { PipelineRunRepo } from "@scarn/core/pipeline-executions/pipeline-run/application/pipeline-run-repo";
import { DrizzlePipelineRunRepo } from "@scarn/core/pipeline-executions/pipeline-run/infra/drizzle-pipeline-run-repo";
import type { NodeVisitQuestionRepo } from "@scarn/core/pipeline-executions/pipeline-run/application/node-visit-question-repo";
import { DrizzleNodeVisitQuestionRepo } from "@scarn/core/pipeline-executions/pipeline-run/infra/drizzle-node-visit-question-repo";
import type { ProjectInboxWaitReader } from "@scarn/core/pipeline-executions/pipeline-run/application/project-inbox-wait-reader";
import { DrizzleProjectInboxWaitReader } from "@scarn/core/pipeline-executions/pipeline-run/infra/drizzle-project-inbox-wait-reader";
import type { ProjectRunsReader } from "@scarn/core/pipeline-executions/project-runs/application/project-runs-reader";
import { DrizzleProjectRunsReader } from "@scarn/core/pipeline-executions/project-runs/infra/drizzle-project-runs-reader";
import type { PipelineRunSummaryReader } from "@scarn/core/pipeline-executions/pipeline-run/application/pipeline-run-summary-reader";
import { DrizzlePipelineRunSummaryReader } from "@scarn/core/pipeline-executions/pipeline-run/infra/drizzle-pipeline-run-summary-reader";
import { DrizzleSlackRunStartReader } from "@scarn/core/pipeline-executions/pipeline-run/infra/drizzle-slack-run-start-reader";
import { DrizzleTaskRunStepKeyReader } from "@scarn/core/pipeline-executions/pipeline-run/infra/drizzle-task-run-step-key-reader";
import type { TaskRunStepKeyReader } from "@scarn/core/tasks/task-run/application/task-run-step-key-reader";
import type { TaskArtifactResolutionRepo } from "@scarn/core/tasks/task-run/application/task-artifact-resolution-repo";
import { DrizzleTaskArtifactResolutionRepo } from "@scarn/core/tasks/task-run/infra/drizzle-task-artifact-resolution-repo";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import { DrizzleTaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/infra/drizzle-task-execution-config-repo";
import type { AgentSessionRepo } from "@scarn/core/tasks/agent-session/application/agent-session-repo";
import { DrizzleAgentSessionRepo } from "@scarn/core/tasks/agent-session/infra/drizzle-agent-session-repo";
import type { ConversationRepo } from "@scarn/core/conversations/conversation/application/conversation-repo";
import { DrizzleConversationRepo } from "@scarn/core/conversations/conversation/infra/drizzle-conversation-repo";
import type { TaskRunHistoryReader } from "@scarn/core/tasks/task-run/application/task-run-history-reader";
import type { RepoConversationReader } from "@scarn/core/conversations/conversation/application/repo-conversation-reader";
import { DrizzleRepoConversationReader } from "@scarn/core/conversations/conversation/infra/drizzle-repo-conversation-reader";
import { DrizzleTaskRunHistoryReader } from "@scarn/core/tasks/task-run/infra/drizzle-task-run-history-reader";
import type { TaskRunSnapshotReader } from "@scarn/core/tasks/task-run/application/task-run-snapshot-reader";
import { DrizzleTaskRunSnapshotReader } from "@scarn/core/tasks/task-run/infra/drizzle-task-run-snapshot-reader";
import { InMemoryDomainEventDispatcher } from "@scarn/core/lib/domain-events/in-memory-domain-event-dispatcher";
import { createOutbox } from "@scarn/core/lib/outbox/outbox";
import {
  enqueueConversationTurnWakeup,
  enqueueEventOwnerWakeup,
  enqueueGroupSlotWakeup,
} from "@scarn/core/pipeline-executions/pipeline-run/application/event-owner-wakeup";
import { drainEventOwner } from "@scarn/core/pipeline-executions/pipeline-run/application/drain-event-owner";
import {
  createConversationTurnWakeupHandler,
  createEventOwnerWakeupHandler,
  createGroupSlotWakeupHandler,
} from "@scarn/core/pipeline-executions/pipeline-run/infra/event-owner-wakeup-handler";
import { eventOwnersWaitingInGroups } from "@scarn/core/pipeline-executions/pipeline-run/infra/event-owner-waiters";
import type { EventRuleAdmissionOwner } from "@scarn/core/pipeline-executions/pipeline-run/infra/event-rule-admission-queries";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { reportRunCompletions } from "@scarn/core/pipeline-executions/pipeline-run/application/report-run-completion";
import { deleteTaskSessions } from "@scarn/core/tasks/task-run/application/delete-task-sessions";
import { passConversationTurn } from "@scarn/core/pipeline-executions/pipeline-run/application/advance-pipeline-run";
import type {
  ConversationTurnWakeup,
  GroupSlotWakeup,
} from "@scarn/core/pipeline-executions/pipeline-run/contracts/event-owner-wakeup-stored";
import type { OutboxHandlerRegistry } from "@scarn/core/lib/outbox/outbox-handler-registry";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { SystemAuthorizationService } from "@scarn/core/access/authorization/infra/system-authorization-service";
import type { WorkItemActivityRepo } from "@scarn/core/work-items/work-item-activity/application/work-item-activity-repo";
import { DrizzleWorkItemActivityRepo } from "@scarn/core/work-items/work-item-activity/infra/drizzle-work-item-activity-repo";
import { ProjectAuthorizationService } from "@scarn/core/access/authorization/infra/project-authorization-service";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AnalyticsPort } from "@scarn/core/lib/analytics/analytics-port";
import { PostHogAnalytics } from "@scarn/core/lib/analytics/posthog-analytics";
import type { SecretCipher } from "@scarn/core/secrets/secret/application/secret-cipher";
import { LazySecretCipher } from "@scarn/core/secrets/secret/infra/load-secret-cipher-from-env";
import type { SecretRepo } from "@scarn/core/secrets/secret/application/secret-repo";
import { DrizzleSecretRepo } from "@scarn/core/secrets/secret/infra/drizzle-secret-repo";
import type { SecretDeliveryRepo } from "@scarn/core/secrets/secret-delivery/application/secret-delivery-repo";
import { DrizzleSecretDeliveryRepo } from "@scarn/core/secrets/secret-delivery/infra/drizzle-secret-delivery-repo";
import type { ManagedConnectionRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-connection-repo";
import type { ManagedOAuthAttemptRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-oauth-attempt-repo";
import type { ManagedOAuthGrantRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-oauth-grant-repo";
import type { ManagedConnectionEventRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-connection-event-repo";
import { DrizzleManagedConnectionRepo } from "@scarn/core/connections/managed-mcp-connection/infra/drizzle-managed-connection-repo";
import type { ProjectConnectorRepo } from "@scarn/core/connections/project-connector/application/project-connector-repo";
import { DrizzleProjectConnectorRepo } from "@scarn/core/connections/project-connector/infra/drizzle-project-connector-repo";
import { DrizzleManagedOAuthAttemptRepo } from "@scarn/core/connections/managed-mcp-connection/infra/drizzle-managed-oauth-attempt-repo";
import { DrizzleManagedOAuthGrantRepo } from "@scarn/core/connections/managed-mcp-connection/infra/drizzle-managed-oauth-grant-repo";
import { DrizzleManagedConnectionEventRepo } from "@scarn/core/connections/managed-mcp-connection/infra/drizzle-managed-connection-event-repo";
import type { ManagedLaunchRepo } from "@scarn/core/connections/managed-mcp-connection/application/managed-launch-repo";
import { DrizzleManagedLaunchRepo } from "@scarn/core/connections/managed-mcp-connection/infra/drizzle-managed-launch-repo";
import type { ManagedOAuthProviders } from "@scarn/core/connections/managed-mcp-connection/application/managed-oauth-providers";
import type { ManagedOAuthClientRegistry } from "@scarn/core/connections/managed-mcp-connection/application/managed-oauth-client-registry";
import type { ManagedConfidentialClients } from "@scarn/core/connections/managed-mcp-connection/application/managed-confidential-clients";
import { DrizzleManagedConfidentialClients } from "@scarn/core/connections/managed-mcp-connection/infra/drizzle-managed-confidential-clients";
import {
  defaultConfidentialClientsFromEnv,
  EnvDefaultConfidentialClients,
} from "@scarn/core/connections/managed-mcp-connection/infra/env-default-confidential-clients";
import { managedOAuthClientRegistry as createManagedOAuthClientRegistry } from "@scarn/core/connections/managed-mcp-connection/infra/managed-oauth-client-registries";
import type { ManagedConnectionPresets } from "@scarn/core/connections/managed-mcp-connection/application/managed-connection-preset";
import { ManagedGrantCrypto } from "@scarn/core/connections/managed-mcp-connection/application/managed-grant-crypto";
import type { ManagedMcpToolLister } from "@scarn/core/connections/managed-mcp-connection/application/managed-mcp-tool-lister";
import { ManagedMcpToolCache } from "@scarn/core/connections/managed-mcp-connection/application/managed-mcp-tool-cache";
import { ManagedAccessTokenCache } from "@scarn/core/connections/managed-mcp-connection/application/managed-access-token-cache";
import { SdkManagedMcpToolLister } from "@scarn/core/connections/managed-mcp-connection/infra/sdk-managed-mcp-tool-lister";
import type { ManagedMcpPassthrough } from "@scarn/core/connections/managed-mcp-connection/application/managed-mcp-passthrough";
import type { ManagedHttpMcpAdapter } from "@scarn/core/connections/managed-mcp-connection/application/managed-http-mcp-adapter";
import type { ManagedKeySecrets } from "@scarn/core/connections/managed-mcp-connection/application/managed-key-secrets";
import { SecretRepoManagedKeySecrets } from "@scarn/core/connections/managed-mcp-connection/infra/secret-repo-managed-key-secrets";
import { RequireReconnectOnProjectSecretRemoved } from "@scarn/core/connections/managed-mcp-connection/application/require-reconnect-on-project-secret-removed";
import { PROJECT_SECRET_REMOVED_DOMAIN_EVENT_TYPE } from "@scarn/core/secrets/secret/domain/project-secret-removed.domain-event";
import { GuardedMcpPassthrough } from "@scarn/core/connections/managed-mcp-connection/infra/guarded-mcp-passthrough";
import { GuardedHttpMcpAdapter } from "@scarn/core/connections/managed-mcp-connection/infra/guarded-http-mcp-adapter";
import { GuardedOpenApiSpecFetcher } from "@scarn/core/connections/managed-mcp-connection/infra/guarded-openapi-spec-fetcher";
import type { OpenApiSpecFetcher } from "@scarn/core/connections/managed-mcp-connection/application/fetch-openapi-spec";
import { scheduleBackgroundTask } from "@scarn/core/lib/background-tasks";
import { McpOAuthProviders } from "@scarn/core/connections/managed-mcp-connection/infra/mcp-oauth-providers";
import { ManagedConnectionGuards } from "@scarn/core/connections/managed-mcp-connection/infra/managed-connection-guards";
import { resolveManagedMcpHostOverrides } from "@scarn/core/connections/managed-mcp-connection/infra/managed-mcp-host-overrides";
import { GuardedMcpServerProber } from "@scarn/core/connections/managed-mcp-connection/infra/guarded-mcp-server-prober";
import type { ManagedMcpServerProber } from "@scarn/core/connections/managed-mcp-connection/application/managed-mcp-server-prober";
import {
  GuardedAuthorizeProbe,
  MANAGED_OAUTH_AUTHORIZE_PROBE_TIMEOUT_MS,
} from "@scarn/core/connections/managed-mcp-connection/infra/guarded-authorize-probe";
import type { ManagedOAuthAuthorizeProbe } from "@scarn/core/connections/managed-mcp-connection/application/managed-oauth-authorize-probe";
import { managedConnectionPresetCatalog } from "@scarn/core/connections/managed-mcp-connection/infra/managed-connection-presets";
import type {
  WorkSignal,
  WorkSignalConnectionConfig,
  WorkSignalPresence,
} from "@scarn/core/tasks/task-run/application/work-signal";
import { CachedWorkSignalPresence } from "@scarn/core/tasks/task-run/infra/cached-work-signal-presence";
import {
  createWorkSignalFromEnv,
  resolveWorkSignalConnectionFromEnv,
} from "@scarn/core/tasks/task-run/infra/http-work-signal";
import {
  AsyncLocalWorkNotifier,
  type WorkNotifier,
} from "@scarn/core/tasks/task-run/application/work-notifier";

export type CreateAppContextOverrides = {
  timeProvider?: TimeProvider;
  projectRepo?: ProjectRepo;
  workItemRepo?: WorkItemRepo;
  workItemTitleReader?: WorkItemTitleReader;
  childWorkItemReader?: ChildWorkItemReader;
  workItemCommentRepo?: WorkItemCommentRepo;
  storeEntryRepo?: StoreEntryRepo;
  projectFileRepo?: ProjectFileRepo;
  projectFileUploadRepo?: ProjectFileUploadRepo;
  runOutputsRepo?: RunOutputsRepo;
  filesSearchRepo?: FilesSearchRepo;
  fileContentIndexRepo?: FileContentIndexRepo;
  workItemBlockRepo?: WorkItemBlockRepo;
  githubRelationshipPendingRefRepo?: GithubRelationshipPendingRefRepo;
  stepDefinitionRepo?: StepDefinitionRepo;
  environmentRepo?: EnvironmentRepo;
  concurrencyGroupRepo?: ConcurrencyGroupRepo;
  taskRepo?: TaskRepo;
  grantRequestRepo?: GrantRequestRepo;
  machineRepo?: MachineRepo;
  taskSummaryReader?: TaskSummaryReader;
  taskRunRepo?: TaskRunRepo;
  artifactRepo?: ArtifactRepo;
  artifactBundleRepo?: ArtifactBundleRepo;
  /** Bundle file/size limits; defaults to `resolveArtifactBundleLimits(process.env)`. */
  artifactBundleLimits?: ArtifactBundleLimits;
  artifactShareRepo?: ArtifactShareRepo;
  /** Share-link config; defaults to `resolveArtifactSharingConfig(process.env)`. */
  artifactSharingConfig?: ArtifactSharingConfig;
  /** Rate limiter for anonymous content-origin reads; defaults to an in-memory, per-instance one. */
  contentRateLimiter?: ContentRateLimiter;
  artifactFailureRepo?: ArtifactFailureRepo;
  pipelineGraphRepo?: PipelineGraphRepo;
  pipelineGraphVersionRepo?: PipelineGraphVersionRepo;
  builderDraftRepo?: BuilderDraftRepo;
  builderLibraryPickRepo?: BuilderLibraryPickRepo;
  setupRepo?: SetupRepo;
  /** The bundled `@scarn/sdk` library installs build with; defaults to `bundledLibraryPackageInfo(process.env)`. */
  libraryPackageInfo?: LibraryPackageInfo;
  automationRepo?: AutomationRepo;
  automationScheduleRepo?: AutomationScheduleRepo;
  automationEventRuleRepo?: AutomationEventRuleRepo;
  workItemAutomationRepo?: WorkItemAutomationRepo;
  workItemActivityRepo?: WorkItemActivityRepo;
  /** Wraps (or replaces) the `AutomationRunner` behind `WorkItemEventsPort`. */
  workItemEvents?: (runner: WorkItemEventsPort) => WorkItemEventsPort;
  pipelineRunRepo?: PipelineRunRepo;
  nodeVisitQuestionRepo?: NodeVisitQuestionRepo;
  projectInboxWaitReader?: ProjectInboxWaitReader;
  projectRunsReader?: ProjectRunsReader;
  pipelineRunSummaryReader?: PipelineRunSummaryReader;
  taskRunStepKeyReader?: TaskRunStepKeyReader;
  taskArtifactResolutionRepo?: TaskArtifactResolutionRepo;
  taskExecutionConfigRepo?: TaskExecutionConfigRepo;
  agentSessionRepo?: AgentSessionRepo;
  conversationRepo?: ConversationRepo;
  standaloneConversationTurnRepo?: StandaloneConversationTurnRepo;
  repoConversationReader?: RepoConversationReader;
  taskRunHistoryReader?: TaskRunHistoryReader;
  taskRunSnapshotReader?: TaskRunSnapshotReader;
  domainEventDispatcher?: InMemoryDomainEventDispatcher;
  /** Outbox handlers by topic; tests pass one with test-only topics registered. */
  outboxHandlerRegistry?: OutboxHandlerRegistry;
  userNotificationRepo?: UserNotificationRepo;
  notificationDeliveryRepo?: NotificationDeliveryRepo;
  notificationProvenanceReader?: NotificationProvenanceReader;
  commentArtifactReader?: CommentArtifactReader;
  notificationChannelAdapterRegistry?: NotificationChannelAdapterRegistry;
  githubInstallationRepo?: GitHubInstallationRepo;
  slackInstallationRepo?: SlackInstallationRepo;
  slackInstallStateNonces?: SlackInstallStateNonceStore;
  /** Tests point it at `FakeSlack` (`new FetchSlackWebApi({ baseUrl })`). */
  slackWebApi?: SlackWebApi;
  /**
   * Test-only: the Slack app's credentials, or null for "not configured"
   * (every Slack route answers 404). Unset, the routes read
   * `getSlackAppConfig()`.
   */
  slackAppConfig?: () => SlackAppCredentials | null;
  inboundEventRepo?: InboundEventRepo;
  /** What an `app_mention` does; unset, it starts the matching pipeline. */
  slackMentionHandler?: SlackMentionHandler;
  slackThreadRepo?: SlackThreadRepo;
  /** Test-only: wraps the run-ended port, which promotes held runs and replies to Slack threads. */
  pipelineRunEnded?: (production: PipelineRunEndedPort) => PipelineRunEndedPort;
  slackDirectory?: SlackDirectory;
  projectIntegrationRepo?: ProjectIntegrationRepo;
  projectInviteRepo?: ProjectInviteRepo;
  orgRepo?: OrgRepo;
  usernameReader?: UsernameReader;
  commentTaskNameReader?: CommentTaskNameReader;
  usageMeterRepo?: UsageMeterRepo;
  storageUsageReader?: StorageUsageReader;
  logFeedStore?: LogFeedStore;
  storageSweepRepo?: StorageSweepRepo;
  objectStore?: ObjectStore | null;
  objectStorageBucket?: string | null;
  secretCipher?: SecretCipher;
  secretRepo?: SecretRepo;
  secretDeliveryRepo?: SecretDeliveryRepo;
  managedConnectionRepo?: ManagedConnectionRepo;
  projectConnectorRepo?: ProjectConnectorRepo;
  managedOAuthAttemptRepo?: ManagedOAuthAttemptRepo;
  managedOAuthGrantRepo?: ManagedOAuthGrantRepo;
  managedConnectionEventRepo?: ManagedConnectionEventRepo;
  managedLaunchRepo?: ManagedLaunchRepo;
  managedOAuthProviders?: ManagedOAuthProviders;
  managedOAuthClientRegistry?: ManagedOAuthClientRegistry;
  managedConfidentialClients?: ManagedConfidentialClients;
  managedOAuthAuthorizeProbe?: ManagedOAuthAuthorizeProbe;
  managedMcpServerProber?: ManagedMcpServerProber;
  managedConnectionPresets?: ManagedConnectionPresets;
  managedMcpToolLister?: ManagedMcpToolLister;
  managedMcpToolCache?: ManagedMcpToolCache;
  managedAccessTokenCache?: ManagedAccessTokenCache;
  managedMcpPassthrough?: ManagedMcpPassthrough;
  managedHttpMcpAdapter?: ManagedHttpMcpAdapter;
  openApiSpecFetcher?: OpenApiSpecFetcher;
  managedKeySecrets?: ManagedKeySecrets;
  /** The app's public URL; defaults to `APP_URL`. */
  appUrl?: string | null;
  /** The API's own public URL (`${apiUrl}/api`); defaults to `API_URL`, then to `appUrl`. */
  apiUrl?: string | null;
  /** Test-only: loopback origins every connection's outbound guard may reach over HTTP. */
  managedOAuthLoopbackOrigins?: string[];
  createUserAuthorizationService?: (
    actorId: UuidV7,
  ) => UserAuthorizationService;
  logger?: Logger;
  analytics?: AnalyticsPort;
  workSignal?: WorkSignal;
  /** The uncached presence source; `createAppContext` wraps it in the per-project cache. */
  workSignalPresence?: WorkSignalPresence;
  workNotifier?: WorkNotifier;
  workSignalConnection?: WorkSignalConnectionConfig | null;
  logFeedConnection?: LogFeedConnectionConfig | null;
};

/**
 * Resolve the durable object store from the environment, or null when object
 * storage is not configured (log archival then degrades gracefully).
 *
 * This is import-safe: it only checks whether `S3_BUCKET` is set (which never
 * throws) and defers reading credentials + constructing the S3 client until the
 * store is first used. That way evaluating this module during `next build`
 * (page-data collection) does not fail when credentials are absent in the build
 * environment; a genuine misconfiguration surfaces at request time instead.
 */
const resolveObjectStore = (): ObjectStore | null =>
  isS3ObjectStoreConfigured() ? new LazyS3ObjectStore() : null;

/**
 * The configured object-storage bucket, used to build canonical
 * `s3://<bucket>/<key>` store references for artifacts. Read import-safely (a
 * plain env lookup that never throws); null when object storage is unconfigured.
 */
const resolveObjectStorageBucket = (): string | null =>
  process.env["S3_BUCKET"] ?? null;

export function createAppContext(overrides?: CreateAppContextOverrides) {
  const logger = overrides?.logger ?? noopLogger;
  const analytics = overrides?.analytics ?? new PostHogAnalytics(logger);
  const timeProvider = overrides?.timeProvider ?? systemTimeProvider;
  const domainEventDispatcher =
    overrides?.domainEventDispatcher ?? new InMemoryDomainEventDispatcher();
  const outbox = createOutbox({
    timeProvider,
    logger,
    registry: overrides?.outboxHandlerRegistry,
  });
  let slackMessageDeps: SlackMessageOutboxDeps | null = null;
  if (!overrides?.outboxHandlerRegistry) {
    outbox.registry.register(
      createSlackMessageOutboxHandler(() => {
        if (!slackMessageDeps) {
          throw new Error(
            "Slack message handler used before the app context was built",
          );
        }
        return slackMessageDeps;
      }),
    );
  }
  const projectRepo = overrides?.projectRepo ?? new DrizzleProjectRepo(logger);
  const workItemRepo =
    overrides?.workItemRepo ?? new DrizzleWorkItemRepo(logger);
  const workItemTitleReader =
    overrides?.workItemTitleReader ?? new DrizzleWorkItemTitleReader();
  const childWorkItemReader =
    overrides?.childWorkItemReader ?? new DrizzleChildWorkItemReader();
  const workItemCommentRepo =
    overrides?.workItemCommentRepo ?? new DrizzleWorkItemCommentRepo();
  const storeEntryRepo =
    overrides?.storeEntryRepo ?? new DrizzleStoreEntryRepo(logger);
  const projectFileRepo =
    overrides?.projectFileRepo ?? new DrizzleProjectFileRepo();
  const projectFileUploadRepo =
    overrides?.projectFileUploadRepo ?? new DrizzleProjectFileUploadRepo();
  const runOutputsRepo =
    overrides?.runOutputsRepo ?? new DrizzleRunOutputsRepo();
  const filesSearchRepo =
    overrides?.filesSearchRepo ?? new DrizzleFilesSearchRepo();
  const fileContentIndexRepo =
    overrides?.fileContentIndexRepo ?? new DrizzleFileContentIndexRepo();
  const workItemBlockRepo =
    overrides?.workItemBlockRepo ?? new DrizzleWorkItemBlockRepo();
  const githubRelationshipPendingRefRepo =
    overrides?.githubRelationshipPendingRefRepo ??
    new DrizzleGithubRelationshipPendingRefRepo();
  const stepDefinitionRepo =
    overrides?.stepDefinitionRepo ?? new DrizzleStepDefinitionRepo(logger);
  const environmentRepo =
    overrides?.environmentRepo ?? new DrizzleEnvironmentRepo(logger);
  const concurrencyGroupRepo =
    overrides?.concurrencyGroupRepo ?? new DrizzleConcurrencyGroupRepo();
  const taskRepo = overrides?.taskRepo ?? new DrizzleTaskRepo(logger);
  const grantRequestRepo =
    overrides?.grantRequestRepo ?? new DrizzleGrantRequestRepo();
  const machineRepo = overrides?.machineRepo ?? new DrizzleMachineRepo(logger);
  const taskSummaryReader =
    overrides?.taskSummaryReader ?? new DrizzleTaskSummaryReader();
  const taskRunRepo =
    overrides?.taskRunRepo ?? new DrizzleTaskRunRepo(timeProvider, logger);
  const artifactRepo = overrides?.artifactRepo ?? new DrizzleArtifactRepo();
  const artifactBundleRepo =
    overrides?.artifactBundleRepo ?? new DrizzleArtifactBundleRepo();
  const artifactBundleLimits =
    overrides?.artifactBundleLimits ?? resolveArtifactBundleLimits(process.env);
  const artifactShareRepo =
    overrides?.artifactShareRepo ?? new DrizzleArtifactShareRepo();
  const artifactFailureRepo =
    overrides?.artifactFailureRepo ?? new DrizzleArtifactFailureRepo();
  const pipelineGraphRepo =
    overrides?.pipelineGraphRepo ?? new DrizzlePipelineGraphRepo(logger);
  const pipelineGraphVersionRepo =
    overrides?.pipelineGraphVersionRepo ??
    new DrizzlePipelineGraphVersionRepo(logger);
  const builderDraftRepo =
    overrides?.builderDraftRepo ?? new DrizzleBuilderDraftRepo();
  const builderLibraryPickRepo =
    overrides?.builderLibraryPickRepo ??
    new DrizzleBuilderLibraryPickRepo(logger);
  const setupRepo = overrides?.setupRepo ?? new DrizzleSetupRepo(logger);
  const libraryPackageInfo =
    overrides?.libraryPackageInfo ?? bundledLibraryPackageInfo(process.env);
  const automationRepo =
    overrides?.automationRepo ?? new DrizzleAutomationRepo(logger);
  const automationScheduleRepo =
    overrides?.automationScheduleRepo ?? new DrizzleAutomationScheduleRepo();
  const automationEventRuleRepo =
    overrides?.automationEventRuleRepo ?? new DrizzleAutomationEventRuleRepo();
  const workItemAutomationRepo =
    overrides?.workItemAutomationRepo ??
    new DrizzleWorkItemAutomationRepo(logger);
  const workItemActivityRepo =
    overrides?.workItemActivityRepo ?? new DrizzleWorkItemActivityRepo();
  const pipelineRunRepo =
    overrides?.pipelineRunRepo ?? new DrizzlePipelineRunRepo(logger);
  const nodeVisitQuestionRepo =
    overrides?.nodeVisitQuestionRepo ?? new DrizzleNodeVisitQuestionRepo();
  const projectInboxWaitReader =
    overrides?.projectInboxWaitReader ?? new DrizzleProjectInboxWaitReader();
  const projectRunsReader =
    overrides?.projectRunsReader ?? new DrizzleProjectRunsReader();
  const pipelineRunSummaryReader =
    overrides?.pipelineRunSummaryReader ??
    new DrizzlePipelineRunSummaryReader(timeProvider);
  const slackRunStartReader = new DrizzleSlackRunStartReader();
  const taskRunStepKeyReader =
    overrides?.taskRunStepKeyReader ?? new DrizzleTaskRunStepKeyReader();
  const taskArtifactResolutionRepo =
    overrides?.taskArtifactResolutionRepo ??
    new DrizzleTaskArtifactResolutionRepo();
  const taskExecutionConfigRepo =
    overrides?.taskExecutionConfigRepo ??
    new DrizzleTaskExecutionConfigRepo(logger);
  const agentSessionRepo =
    overrides?.agentSessionRepo ?? new DrizzleAgentSessionRepo();
  const conversationRepo =
    overrides?.conversationRepo ?? new DrizzleConversationRepo();
  const standaloneConversationTurnRepo =
    overrides?.standaloneConversationTurnRepo ??
    new DrizzleStandaloneConversationTurnRepo();
  const repoConversationReader =
    overrides?.repoConversationReader ?? new DrizzleRepoConversationReader();
  const taskRunHistoryReader =
    overrides?.taskRunHistoryReader ?? new DrizzleTaskRunHistoryReader();
  const taskRunSnapshotReader =
    overrides?.taskRunSnapshotReader ??
    new DrizzleTaskRunSnapshotReader(timeProvider, logger);
  const userNotificationRepo =
    overrides?.userNotificationRepo ?? new DrizzleUserNotificationRepo(logger);
  const notificationDeliveryRepo =
    overrides?.notificationDeliveryRepo ??
    new DrizzleNotificationDeliveryRepo(logger);
  const notificationProvenanceReader =
    overrides?.notificationProvenanceReader ??
    new DrizzleNotificationProvenanceReader();
  const commentArtifactReader =
    overrides?.commentArtifactReader ?? new DrizzleCommentArtifactReader();
  const notificationChannelAdapterRegistry =
    overrides?.notificationChannelAdapterRegistry ??
    new DefaultNotificationChannelAdapterRegistry();
  const githubInstallationRepo =
    overrides?.githubInstallationRepo ?? new DrizzleGitHubInstallationRepo();
  const slackInstallationRepo =
    overrides?.slackInstallationRepo ?? new DrizzleSlackInstallationRepo();
  const slackInstallStateNonces =
    overrides?.slackInstallStateNonces ??
    new DrizzleSlackInstallStateNonceStore();
  const slackWebApi =
    overrides?.slackWebApi ?? new FetchSlackWebApi({ logger });
  const slackAppConfig = overrides?.slackAppConfig ?? null;
  const inboundEventRepo =
    overrides?.inboundEventRepo ?? new DrizzleInboundEventRepo();
  const slackThreadRepo =
    overrides?.slackThreadRepo ?? new DrizzleSlackThreadRepo();
  let slackMentionDeps: StartPipelineFromSlackMentionDeps | null = null;
  const slackMentionHandler =
    overrides?.slackMentionHandler ??
    createStartPipelineSlackMentionHandler(() => {
      if (!slackMentionDeps) {
        throw new Error(
          "Slack mention handler used before the app context was built",
        );
      }
      return slackMentionDeps;
    });
  const projectIntegrationRepo =
    overrides?.projectIntegrationRepo ??
    new DrizzleProjectIntegrationRepo(logger);
  const projectInviteRepo =
    overrides?.projectInviteRepo ?? new DrizzleProjectInviteRepo();
  const orgRepo = overrides?.orgRepo ?? new DrizzleOrgRepo();
  const usernameReader =
    overrides?.usernameReader ?? new DrizzleUsernameReader();
  const commentTaskNameReader =
    overrides?.commentTaskNameReader ?? new DrizzleCommentTaskNameReader();
  const usageMeterRepo =
    overrides?.usageMeterRepo ?? new DrizzleUsageMeterRepo();
  const storageUsageReader =
    overrides?.storageUsageReader ?? new DrizzleStorageUsageReader();
  const logFeedStore =
    overrides?.logFeedStore ?? createLogFeedStoreFromEnv(logger);
  const logFeedConnection =
    overrides?.logFeedConnection !== undefined
      ? overrides.logFeedConnection
      : resolveLogFeedConnectionFromEnv();
  const storageSweepRepo =
    overrides?.storageSweepRepo ?? new DrizzleStorageSweepRepo();
  const objectStore =
    overrides?.objectStore !== undefined
      ? overrides.objectStore
      : resolveObjectStore();
  const objectStorageBucket =
    overrides?.objectStorageBucket !== undefined
      ? overrides.objectStorageBucket
      : resolveObjectStorageBucket();
  const secretCipher: SecretCipher =
    overrides?.secretCipher ?? new LazySecretCipher();
  const secretRepo = overrides?.secretRepo ?? new DrizzleSecretRepo(logger);
  const secretDeliveryRepo =
    overrides?.secretDeliveryRepo ?? new DrizzleSecretDeliveryRepo();
  const managedConnectionRepo =
    overrides?.managedConnectionRepo ??
    new DrizzleManagedConnectionRepo(logger);
  const projectConnectorRepo =
    overrides?.projectConnectorRepo ?? new DrizzleProjectConnectorRepo(logger);
  const managedLaunchRepo =
    overrides?.managedLaunchRepo ?? new DrizzleManagedLaunchRepo(logger);
  const managedOAuthAttemptRepo =
    overrides?.managedOAuthAttemptRepo ?? new DrizzleManagedOAuthAttemptRepo();
  const managedOAuthGrantRepo =
    overrides?.managedOAuthGrantRepo ?? new DrizzleManagedOAuthGrantRepo();
  const managedConnectionEventRepo =
    overrides?.managedConnectionEventRepo ??
    new DrizzleManagedConnectionEventRepo();
  const managedGrantCrypto = new ManagedGrantCrypto(secretCipher);
  const slackBotTokens = new CipherSlackBotTokens(secretCipher);
  const slackDirectory =
    overrides?.slackDirectory ??
    new CachedSlackDirectory({
      slackWebApi,
      slackBotTokens,
      timeProvider,
      logger,
    });
  const { appUrl, apiBaseUrl } = resolvePublicUrls({
    appUrl:
      overrides?.appUrl !== undefined
        ? overrides.appUrl
        : process.env["APP_URL"],
    apiUrl:
      overrides?.apiUrl !== undefined
        ? overrides.apiUrl
        : process.env["API_URL"],
  });
  const artifactSharingConfig =
    overrides?.artifactSharingConfig ??
    applyContentOriginIsolationCheck(
      resolveArtifactSharingConfig(process.env),
      {
        appUrl,
        apiUrl: apiBaseUrl,
        cookieDomain: process.env["BETTER_AUTH_COOKIE_DOMAIN"] ?? null,
      },
      (problems) => {
        logger.error(
          { problems },
          "artifact sharing disabled: SCARN_ARTIFACT_CONTENT_URL is not an isolated origin",
        );
      },
    );
  const contentRateLimiter =
    overrides?.contentRateLimiter ?? new InMemoryContentRateLimiter();
  const managedMcpHostOverrides = resolveManagedMcpHostOverrides(process.env);
  const managedConnectionGuards = new ManagedConnectionGuards({
    loopbackOrigins: overrides?.managedOAuthLoopbackOrigins ?? [],
    ...(managedMcpHostOverrides === undefined
      ? {}
      : { transport: managedMcpHostOverrides }),
  });
  const managedOAuthAuthorizeProbe =
    overrides?.managedOAuthAuthorizeProbe ??
    new GuardedAuthorizeProbe(
      new ManagedConnectionGuards({
        loopbackOrigins: overrides?.managedOAuthLoopbackOrigins ?? [],
        timeoutMs: MANAGED_OAUTH_AUTHORIZE_PROBE_TIMEOUT_MS,
      }),
    );
  const managedConnectionPresets =
    overrides?.managedConnectionPresets ?? managedConnectionPresetCatalog;
  const managedConfidentialClients =
    overrides?.managedConfidentialClients ??
    new EnvDefaultConfidentialClients(
      new DrizzleManagedConfidentialClients({ secretCipher, timeProvider }),
      defaultConfidentialClientsFromEnv(process.env),
    );
  const managedKeySecrets =
    overrides?.managedKeySecrets ??
    new SecretRepoManagedKeySecrets({ secretRepo, secretCipher });
  const managedOAuthProviders =
    overrides?.managedOAuthProviders ??
    new McpOAuthProviders({
      timeProvider,
      guards: managedConnectionGuards,
      presets: managedConnectionPresets,
      confidentialClients: managedConfidentialClients,
      keySecrets: managedKeySecrets,
    });
  const managedOAuthClientRegistry =
    overrides?.managedOAuthClientRegistry ??
    createManagedOAuthClientRegistry({
      apiBaseUrl,
      guards: managedConnectionGuards,
      authorizeProbe: managedOAuthAuthorizeProbe,
      timeProvider,
      confidentialClients: managedConfidentialClients,
    });
  const managedMcpServerProber =
    overrides?.managedMcpServerProber ??
    new GuardedMcpServerProber(managedConnectionGuards);
  const managedMcpToolLister =
    overrides?.managedMcpToolLister ??
    new SdkManagedMcpToolLister({ guards: managedConnectionGuards });
  const managedMcpToolCache =
    overrides?.managedMcpToolCache ?? new ManagedMcpToolCache();
  const managedAccessTokenCache =
    overrides?.managedAccessTokenCache ?? new ManagedAccessTokenCache();
  const managedMcpPassthrough =
    overrides?.managedMcpPassthrough ??
    new GuardedMcpPassthrough({ guards: managedConnectionGuards });
  const managedHttpMcpAdapter =
    overrides?.managedHttpMcpAdapter ??
    new GuardedHttpMcpAdapter({ guards: managedConnectionGuards });
  const openApiSpecFetcher =
    overrides?.openApiSpecFetcher ??
    new GuardedOpenApiSpecFetcher(
      managedMcpHostOverrides === undefined
        ? {}
        : { transport: managedMcpHostOverrides },
    );
  const runAfterResponse = (task: Promise<unknown>) => {
    scheduleBackgroundTask(task, logger);
  };
  const envWorkSignal = createWorkSignalFromEnv(logger);
  const workSignal = overrides?.workSignal ?? envWorkSignal;
  const workSignalPresence: WorkSignalPresence = new CachedWorkSignalPresence(
    overrides?.workSignalPresence ?? envWorkSignal,
    timeProvider,
  );
  const workNotifier: WorkNotifier =
    overrides?.workNotifier ?? new AsyncLocalWorkNotifier(logger);
  const workSignalConnection =
    overrides?.workSignalConnection !== undefined
      ? overrides.workSignalConnection
      : resolveWorkSignalConnectionFromEnv();
  const createUserAuthorizationService =
    overrides?.createUserAuthorizationService ??
    ((actorId: UuidV7) =>
      new ProjectAuthorizationService(actorId, projectRepo));

  const taskPipelineRun = pipelineTaskPipelineRunPort(
    {
      pipelineRunRepo,
      pipelineGraphVersionRepo,
      workItemRepo,
      nodeVisitQuestionRepo,
      taskRunSnapshotReader,
    },
    () => context,
  );

  const eventOwnerWakeup = (
    owner: EventRuleAdmissionOwner,
    tx: DbExecutor,
    dedupeKey?: string,
  ) => enqueueEventOwnerWakeup(owner, { outbox }, tx, dedupeKey);
  const conversationTurnWakeup = (
    conversation: ConversationTurnWakeup,
    tx: DbExecutor,
    dedupeKey?: string,
  ) => enqueueConversationTurnWakeup(conversation, { outbox }, tx, dedupeKey);
  const groupSlotWakeup = (group: GroupSlotWakeup, tx: DbExecutor) =>
    enqueueGroupSlotWakeup(group, { outbox }, tx);

  if (!overrides?.outboxHandlerRegistry) {
    outbox.registry.register(
      createEventOwnerWakeupHandler(() => async (owner, tx) => {
        const outcomes = await drainEventOwner(owner, context, tx);
        return async () => {
          await reportRunCompletions(
            outcomes.flatMap((outcome) => outcome.completions),
            context,
          );
          await deleteTaskSessions(
            outcomes.flatMap((outcome) => outcome.endedSessionObjectKeys),
            context,
          );
          outbox.kickAfterCommit();
        };
      }),
    );
  }
  if (!overrides?.outboxHandlerRegistry) {
    outbox.registry.register(
      createConversationTurnWakeupHandler(() => async (conversation, tx) => {
        const stored = await conversationRepo.load(
          conversation.conversationId,
          tx,
        );
        if (!stored || stored.projectId !== conversation.projectId)
          return undefined;
        const endedSessions = new Set<string>();
        const completions = await passConversationTurn(
          conversation.conversationId,
          context,
          tx,
          endedSessions,
        );
        return async () => {
          await reportRunCompletions(completions, context);
          await deleteTaskSessions(endedSessions, context);
          outbox.kickAfterCommit();
        };
      }),
    );
  }
  if (!overrides?.outboxHandlerRegistry) {
    outbox.registry.register(
      createGroupSlotWakeupHandler(async (payload, tx) => {
        const [group] = await context.concurrencyGroupRepo.loadMany(
          [payload.concurrencyGroupId],
          tx,
        );
        if (group?.projectId !== payload.projectId) return;
        await context.taskGroup.released([{ group, scope: payload.scope }], tx);
      }),
    );
  }

  const productionRunEnded = composeRunEndedPorts(
    promoteHeldRunsPort(() => context, eventOwnerWakeup),
    slackRunEndedPort({ slackThreadRepo, projectIntegrationRepo, outbox }),
  );
  const pipelineRunEnded: PipelineRunEndedPort =
    overrides?.pipelineRunEnded?.(productionRunEnded) ?? productionRunEnded;

  const taskGroup = new TaskGroup({
    eventOwnerWakeup,
    wakeEventOwnersInGroups: async (groups, tx) => {
      for (const owner of await eventOwnersWaitingInGroups(groups, tx)) {
        await eventOwnerWakeup(owner, tx);
      }
    },
    standaloneConversationTurnRepo,
    taskRepo,
    concurrencyGroupRepo,
    taskRunRepo,
    workItemBlockRepo,
    taskPipelineRun,
    timeProvider,
    workNotifier,
  });

  const notifications: CreateUserNotificationsDeps = {
    notificationRepo: userNotificationRepo,
    deliveryRepo: notificationDeliveryRepo,
    adapterRegistry: notificationChannelAdapterRegistry,
    provenanceReader: notificationProvenanceReader,
    commentArtifactReader,
    artifactSharingConfig,
  };

  const systemAuthz = new SystemAuthorizationService(projectRepo);
  const automationRunner = new AutomationRunner({
    taskRepo,
    taskRunRepo,
    workItemRepo,
    workItemBlockRepo,
    workItemActivityRepo,
    stepDefinitionRepo,
    taskExecutionConfigRepo,
    pipelineGraphRepo,
    automationRepo,
    workItemAutomationRepo,
    taskGroup,
    workNotifier,
    systemAuthz,
    projectRepo,
    usernameReader,
    pipelineRuns: {
      workItemCommentRepo,
      nodeVisitQuestionRepo,
      pipelineRunRepo,
      pipelineGraphVersionRepo,
      stepDefinitionRepo,
      taskExecutionConfigRepo,
      taskRepo,
      grantRequestRepo,
      taskRunRepo,
      taskRunSnapshotReader,
      conversationRepo,
      standaloneConversationTurnRepo,
      workItemRepo,
      workItemBlockRepo,
      workItemTitleReader,
      usernameReader,
      automationRepo,
      slackRunStartReader,
      taskGroup,
      notifications,
      analytics,
      projectRepo,
      objectStore,
      logger,
      timeProvider,
      workNotifier,
      managedLaunchRepo,
      pipelineRunEnded,
      eventOwnerWakeup,
      outbox,
    },
    logger,
    timeProvider,
  });
  const workItemEvents: WorkItemEventsPort =
    overrides?.workItemEvents?.(automationRunner) ?? automationRunner;

  domainEventDispatcher.register(
    LOG_ARCHIVED_DOMAIN_EVENT_TYPE,
    new RecordUsageOnLogArchived({
      usageMeterRepo,
      timeProvider,
      domainEventDispatcher,
      logger,
    }),
  );

  domainEventDispatcher.register(
    LOG_ARCHIVE_RETRIEVED_DOMAIN_EVENT_TYPE,
    new RecordUsageOnLogArchiveRetrieved({
      usageMeterRepo,
      timeProvider,
      domainEventDispatcher,
    }),
  );

  domainEventDispatcher.register(
    ARTIFACT_STORED_DOMAIN_EVENT_TYPE,
    new RecordUsageOnArtifactStored({
      usageMeterRepo,
      timeProvider,
      domainEventDispatcher,
      logger,
    }),
  );

  domainEventDispatcher.register(
    ARTIFACT_DELETED_DOMAIN_EVENT_TYPE,
    new RecordUsageOnArtifactDeleted({ usageMeterRepo, timeProvider }),
  );

  domainEventDispatcher.register(
    SESSION_SAVED_DOMAIN_EVENT_TYPE,
    new RecordUsageOnSessionSaved({
      usageMeterRepo,
      timeProvider,
      domainEventDispatcher,
      logger,
    }),
  );

  domainEventDispatcher.register(
    SESSIONS_RELEASED_DOMAIN_EVENT_TYPE,
    new RecordUsageOnSessionsReleased({ usageMeterRepo, timeProvider }),
  );

  domainEventDispatcher.register(
    PROJECT_SECRET_REMOVED_DOMAIN_EVENT_TYPE,
    new RequireReconnectOnProjectSecretRemoved({
      managedConnectionRepo,
      managedConnectionEventRepo,
      timeProvider,
    }),
  );

  if (!overrides?.outboxHandlerRegistry) {
    outbox.registry.register(
      createFileContentIndexOutboxHandler({
        projectFileRepo,
        fileContentIndexRepo,
        objectStore,
        timeProvider,
      }),
    );
    domainEventDispatcher.register(
      PROJECT_FILE_WRITTEN_DOMAIN_EVENT_TYPE,
      new RequestFileContentIndexOnFileWritten({
        outbox,
        fileContentIndexRepo,
      }),
    );
  }

  const context = {
    logger,
    analytics,
    projectRepo,
    workItemRepo,
    workItemTitleReader,
    childWorkItemReader,
    workItemCommentRepo,
    storeEntryRepo,
    projectFileRepo,
    projectFileUploadRepo,
    runOutputsRepo,
    filesSearchRepo,
    fileContentIndexRepo,
    workItemBlockRepo,
    workItemEvents,
    githubRelationshipPendingRefRepo,
    stepDefinitionRepo,
    environmentRepo,
    concurrencyGroupRepo,
    taskRepo,
    grantRequestRepo,
    /** Users' CLI installs and the projects they poll (ADR 0028). */
    machineRepo,
    taskGroup,
    taskSummaryReader,
    taskRunRepo,
    artifactRepo,
    artifactBundleRepo,
    artifactBundleLimits,
    artifactShareRepo,
    artifactSharingConfig,
    contentRateLimiter,
    artifactFailureRepo,
    pipelineGraphRepo,
    pipelineGraphVersionRepo,
    /** Deletes a designer chat's draft versions when the chat is deleted. */
    builderDraftRepo,
    builderLibraryPickRepo,
    setupRepo,
    libraryPackageInfo,
    automationRepo,
    automationScheduleRepo,
    automationEventRuleRepo,
    workItemAutomationRepo,
    workItemActivityRepo,
    automationRunner,
    /** The system actor, for unattended starts (scheduled pipeline runs). */
    systemAuthz,
    pipelineRunRepo,
    taskPipelineRun,
    nodeVisitQuestionRepo,
    projectInboxWaitReader,
    projectRunsReader,
    pipelineRunSummaryReader,
    slackRunStartReader,
    taskRunStepKeyReader,
    taskArtifactResolutionRepo,
    notifications,
    taskExecutionConfigRepo,
    agentSessionRepo,
    conversationRepo,
    standaloneConversationTurnRepo,
    repoConversationReader,
    taskRunHistoryReader,
    taskRunSnapshotReader,
    userNotificationRepo,
    notificationDeliveryRepo,
    notificationProvenanceReader,
    commentArtifactReader,
    notificationChannelAdapterRegistry,
    githubInstallationRepo,
    slackInstallationRepo,
    slackInstallStateNonces,
    slackWebApi,
    /** Seals and reads Slack bot tokens; the only place one is decrypted. */
    slackBotTokens,
    /** Null means the routes read `getSlackAppConfig()`. */
    slackAppConfig,
    /** The inbox of signed Slack events, processed after the response. */
    inboundEventRepo,
    slackMentionHandler,
    /** The Slack threads mentions started runs in. */
    slackThreadRepo,
    /** Told, in the transaction, of every run that ends: promotes held runs and replies to its Slack thread. */
    pipelineRunEnded,
    /** Slack people's and channels' names, cached per workspace. */
    slackDirectory,
    projectIntegrationRepo,
    projectInviteRepo,
    orgRepo,
    usernameReader,
    commentTaskNameReader,
    usageMeterRepo,
    storageUsageReader,
    logFeedStore,
    storageSweepRepo,
    objectStore,
    objectStorageBucket,
    secretCipher,
    secretRepo,
    secretDeliveryRepo,
    managedConnectionRepo,
    projectConnectorRepo,
    managedOAuthAttemptRepo,
    managedOAuthGrantRepo,
    managedConnectionEventRepo,
    managedLaunchRepo,
    /** The app's public URL without a trailing slash; null when `APP_URL` is unset. */
    appUrl,
    /** The API's public base URL, including the `/api` mount; null when neither `API_URL` nor `APP_URL` is set. */
    apiBaseUrl,
    managedGrantCrypto,
    managedConnectionPresets,
    managedOAuthProviders,
    managedOAuthClientRegistry,
    managedConfidentialClients,
    managedMcpServerProber,
    /** The outbound guards every connection's calls go through; `reaches` checks a URL they may call. */
    managedConnectionGuards,
    managedMcpToolLister,
    managedMcpToolCache,
    /** Decrypted access tokens the relay reuses while admission still allows them. */
    managedAccessTokenCache,
    managedMcpPassthrough,
    /** Answers relayed MCP requests for HTTP connections (ADR 0040). */
    managedHttpMcpAdapter,
    /** Reads OpenAPI specs at public https URLs for the web app's import. */
    openApiSpecFetcher,
    /** Server-only reads of the project secrets key connections point at. */
    managedKeySecrets,
    /**
     * Keeps the host alive for work that settles after the response is sent;
     * the entry point binds the host with `runWithBackgroundTaskHost`.
     */
    runAfterResponse,
    workSignal,
    /** Which machines hold a push socket per project, cached a few seconds (ADR 0028). */
    workSignalPresence,
    workNotifier,
    workSignalConnection,
    logFeedConnection,
    createUserAuthorizationService,
    domainEventDispatcher,
    /** Messages to outside services, written in a transaction and sent after commit (ADR 0021). */
    outbox,
    eventOwnerWakeup,
    conversationTurnWakeup,
    groupSlotWakeup,
    timeProvider,
  };
  slackMentionDeps = context;
  slackMessageDeps = {
    ...context,
    slackReplyReader: new DrizzleSlackReplyReader(),
  };
  return context;
}

export type AppContext = ReturnType<typeof createAppContext>;

export const DefaultAppContext = createAppContext();
