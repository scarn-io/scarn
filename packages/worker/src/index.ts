export {
  CoreError,
  CoreValidationError,
  ResourceNotFoundError,
  ResourceConflictError,
  ResourceOwnershipError,
  InvariantViolationError,
  PersistenceError,
  ConfigurationError,
  SetupErrorCodes,
} from "./lib/errors";
export {
  parseJsonc,
  stripJsoncComments,
  stripTrailingCommas,
} from "./lib/jsonc";
export { systemTimeProvider } from "./lib/time-provider";
export type { TimeProvider } from "./lib/time-provider";
export {
  anyJsonArraySchema,
  anyJsonObjectSchema,
  anyJsonValueSchema,
} from "./common/contracts/json";
export type {
  AnyJsonArray,
  AnyJsonObject,
  AnyJsonPrimitive,
  AnyJsonValue,
} from "./common/contracts/json";
export {
  createUuidV7,
  isUuidV7,
  parseUuidV7,
} from "./common/contracts/uuid-v7";
export type { UuidV7 } from "./common/contracts/uuid-v7";
export type { OpenCodeMcpServers } from "./common/contracts/opencode-mcp";
export {
  CLI_AUTH_CLIENT_ID,
  resolveScarnBaseUrl,
} from "./auth/session/infra/auth-config";
export { createCliAuthClient } from "./auth/session/infra/auth-client";
export {
  deleteAuthProfile,
  getAuthFilePath,
  loadAuthFile,
  loadAuthProfile,
  saveAuthProfile,
} from "./auth/session/infra/auth-storage";
export {
  getOrCreateAnonymousId,
  getOrCreateMachineId,
  isTelemetryDisabled,
  setTelemetryDisabled,
  getArtifactRetentionSettings,
} from "./auth/session/infra/config-storage";
export type { AuthFile, AuthProfile } from "./auth/session/domain/session";
export type {
  ConfigFile,
  ArtifactRetentionSettings,
} from "./auth/session/domain/session";
export { fetchAuthenticatedSession } from "./auth/session/application/fetch-authenticated-session";
export { loadAuthenticatedSession } from "./auth/session/application/load-authenticated-session";
export { persistAuthenticatedSession } from "./auth/session/application/persist-authenticated-session";
export { WorkerAuthError } from "./auth/session/domain/worker-auth-error";
export type { WorkerAuthErrorReason } from "./auth/session/domain/worker-auth-error";
export { readLocalEnvVars } from "./project/local-env/read-local-env-vars";
export { pollForAccessToken } from "./auth/session/application/poll-for-access-token";
export { requestDeviceAuthorization } from "./auth/session/application/request-device-authorization";
export { readProjectConfig } from "./project/project-config/application/read-project-config";
export { writeProjectConfig } from "./project/project-config/application/write-project-config";
export {
  deriveProjectName,
  loadProjectConfig,
  saveProjectConfig,
} from "./project/project-config/infra/fs-project-config-repo";
export { projectConfigRef } from "./project/project-config/domain/project-config";
export type { ProjectConfig } from "./project/project-config/domain/project-config";
export {
  DEVCONTAINER_CONFIG_PATH,
  hasDevcontainer,
} from "./project/project-setup/application/ensure-devcontainer";
export { localConfigSetup } from "./project/project-setup/application/local-config-setup";
export type { LocalConfigSetupResult } from "./project/project-setup/application/local-config-setup";
export { findMatchingProject } from "./project/project-setup/application/find-matching-project";
export type {
  MatchedProject,
  ProjectMatch,
} from "./project/project-setup/application/find-matching-project";
export { completeProjectHandoff } from "./project/project-setup/application/complete-project-handoff";
export {
  findGitRoot,
  resolveGitRepository,
} from "./project/project-setup/application/resolve-git-repository";
export type { ResolvedGitRepository } from "./project/project-setup/application/resolve-git-repository";
export { verifyRequirements } from "./project/project-setup/application/verify-requirements";
export { discoverRepoAgentTools } from "./project/agent-tools/infra/discover-repo-agent-tools";
export type {
  DiscoveredAgentTools,
  DiscoveredMcpServer,
  DiscoveredSkill,
  SkippedAgentTool,
} from "./project/agent-tools/domain/discovered-agent-tools";
export {
  AGENT_TOOLS_MANIFEST_CAVEATS,
  AGENT_TOOLS_MANIFEST_FILENAME,
  agentToolsManifestPath,
  buildAgentToolsManifest,
  missingRequiredEnv,
} from "./project/agent-tools/domain/agent-tools-manifest";
export type {
  AgentToolsManifest,
  ListedMcpTool,
  ManifestManagedConnection,
  ManifestMcpServer,
  ManifestMcpToolLock,
  ManifestServerConnection,
  ManifestServerListing,
  McpServerAvailability,
} from "./project/agent-tools/domain/agent-tools-manifest";
export {
  DEFAULT_MCP_TOOL_LISTING_TIMEOUT_MS,
  listMcpServerTools,
} from "./project/agent-tools/application/list-mcp-server-tools";
export type {
  McpServerToolListing,
  McpToolLister,
} from "./project/agent-tools/application/list-mcp-server-tools";
export { SdkMcpToolLister } from "./project/agent-tools/infra/sdk-mcp-tool-lister";
export { writeAgentToolsManifest } from "./project/agent-tools/infra/fs-agent-tools-manifest";
export { resolveHostHome } from "./runtime/runtime-service/domain/opencode-runtime-payload";
export { RuntimeNetworkGarbageCollector } from "./runtime/runtime-gc/application/runtime-network-garbage-collector";
export {
  DevcontainerCliLauncher,
  buildDevcontainerCliCommand,
  resolveDevcontainerCliScriptPath,
} from "./runtime/runtime-service/infra/devcontainer-cli-launcher";
export { OpencodeRuntimePayloadProvisioner } from "./runtime/runtime-service/infra/opencode-runtime-payload-provisioner";
export type { OpencodeRuntimePayloadLocation } from "./runtime/runtime-service/infra/opencode-runtime-payload-provisioner";
export {
  OPENCODE_RUNTIME_VERSION,
  resolveHostNativePlatform,
  resolveOpencodeRuntimeVersion,
} from "./runtime/runtime-service/domain/opencode-runtime-payload";
export type {
  OpencodePayloadProgressListener,
  OpencodePayloadProvisionProgress,
  PayloadPlatform,
} from "./runtime/runtime-service/domain/opencode-runtime-payload";
export {
  PIPELINE_DESIGNER_AGENT_NAME,
  PIPELINE_DESIGNER_EDIT_PERMISSIONS,
  PIPELINE_DESIGNER_SHELL_PERMISSIONS,
  buildDesignerPermissions,
  buildOpencodeTuiConfig,
  resolvePermission,
  serializeOpencodeTuiConfig,
} from "./runtime/host-opencode-tui/domain/opencode-tui-config";
export type {
  BuildOpencodeTuiConfigInput,
  OpencodeInjectedAgentConfig,
  OpencodeInjectedConfig,
  OpencodePermissionEffect,
  OpencodePermissionRule,
} from "./runtime/host-opencode-tui/domain/opencode-tui-config";
export {
  assertInteractiveTerminal,
  buildOpencodeAuthLoginArgs,
  buildOpencodeTuiArgs,
  buildOpencodeTuiEnv,
  ensureHostOpencodePayload,
  hasFailedExitCode,
  launchOpencodeAuthLogin,
  launchOpencodeTui,
  resolveHostOpencodeBinary,
} from "./runtime/host-opencode-tui/infra/host-opencode-tui-launcher";
export type {
  EnsureHostOpencodePayloadOptions,
  LaunchOpencodeAuthLoginInput,
  LaunchOpencodeTuiInput,
  LaunchOpencodeTuiResult,
} from "./runtime/host-opencode-tui/infra/host-opencode-tui-launcher";
export { checkOpencodeProviderCredentials } from "./runtime/host-opencode-tui/application/check-opencode-provider-credentials";
export type {
  CheckOpencodeProviderCredentialsInput,
  OpencodeProviderCredentialCheck,
} from "./runtime/host-opencode-tui/application/check-opencode-provider-credentials";
export { detectInstalledAiTools } from "./runtime/host-opencode-tui/application/detect-installed-ai-tools";
export type {
  DetectInstalledAiToolsInput,
  InstalledAiTool,
} from "./runtime/host-opencode-tui/application/detect-installed-ai-tools";
export {
  PIPELINE_BUILDER_DIR,
  PIPELINE_BUILDER_TSCONFIG,
  PIPELINE_BUILDER_TYPECHECK_SCRIPT,
  PIPELINE_BUILDER_TYPECHECK_SCRIPT_NAME,
  STARTER_DEFAULT_AUTOMATION_FILE,
  STARTER_DEFAULT_AUTOMATION_FILENAME,
  STARTER_PIPELINE_FILE,
  STARTER_PIPELINE_FILENAME,
  STARTER_PIPELINE_JSON_FILE,
  STARTER_PIPELINE_JSON_FILENAME,
  STARTER_PIPELINE_KEY,
  buildPipelineBuilderPackageJson,
  scaffoldPipelineBuilderDirectory,
} from "./pipelines/pipeline-definitions/infra/pipeline-builder-scaffolder";
export {
  PIPELINE_BUILDER_LOCKFILES,
  selectPipelineBuilderLockfile,
} from "./runtime/runtime-service/domain/pipeline-builder-lockfiles";
export type {
  BuilderInstaller,
  PipelineBuilderLockfileName,
} from "./runtime/runtime-service/domain/pipeline-builder-lockfiles";
export { detectPipelineRuntime } from "./pipelines/pipeline-definitions/infra/detect-pipeline-runtime";
export {
  checkInstalledSdkVersion,
  findInstalledSdk,
  SDK_VERSION_UNSUPPORTED,
  SdkVersionUnsupportedError,
} from "./pipelines/pipeline-definitions/infra/check-installed-sdk-version";
export type { InstalledSdk } from "./pipelines/pipeline-definitions/infra/check-installed-sdk-version";
export {
  SDK_VERSION_MAX_EXCLUSIVE,
  SDK_VERSION_MIN,
} from "./pipelines/pipeline-definitions/domain/sdk-version-range";
export type { PipelineRuntime } from "./pipelines/pipeline-definitions/infra/detect-pipeline-runtime";
export {
  buildPipelineDocuments,
  listPipelineSourceFiles,
} from "./pipelines/pipeline-definitions/application/build-pipeline-documents";
export type {
  BuildPipelineDocumentsOptions,
  BuildPipelineDocumentsResult,
  BuiltFileReport,
  BuiltFileStatus,
  ServerCatalogResult,
} from "./pipelines/pipeline-definitions/application/build-pipeline-documents";
export { BuildScriptError } from "./pipelines/pipeline-definitions/infra/run-build-script";
export {
  findLibraryEntry,
  listLibraryEntries,
} from "./pipelines/library-entries/application/list-library-entries";
export { renderLibraryEntryModule } from "./pipelines/library-entries/application/render-library-entry-module";
export { LocalArtifactStore } from "./artifacts/artifact-store/infra/local-artifact-store";
export { RemoteArtifactStore } from "./artifacts/artifact-store/infra/remote-artifact-store";
export { CompositeArtifactStore } from "./artifacts/artifact-store/infra/composite-artifact-store";
export { resolveArtifactStores } from "./artifacts/artifact-store/infra/resolve-artifact-stores";
export type { ResolveArtifactStoresOptions } from "./artifacts/artifact-store/infra/resolve-artifact-stores";
export type {
  ArtifactStore,
  SaveArtifactInput,
  SaveArtifactResult,
} from "./artifacts/artifact-store/domain/artifact-store";
export { DefaultOpencodeStepRunner } from "./work/task-run/infra/opencode-step-runner";
export { SdkMcpToolCaller } from "./work/task-run/infra/sdk-mcp-tool-caller";
export {
  mcpBridgeStepEnv,
  openMcpBridgeSession,
} from "./runtime/mcp-bridge/infra";
export type { TaskRunFilesApi } from "./work/task-run/contracts/task-run-files-api";
export {
  processProjectWork,
  runProjectWork,
} from "./work/task-run/application/run-project-work";
export type {
  ProcessProjectWorkDeps,
  ProcessProjectWorkOptions,
  ProcessProjectWorkResult,
  LocalRuntimeSessionStore,
} from "./work/task-run/application/run-project-work";
export { createDefaultProjectWorkDeps } from "./work/task-run/application/default-project-work-deps";
export {
  createMachineReporter,
  toMachineProviders,
} from "./work/task-run/infra/machine-report";
export type {
  MachineProviders,
  MachineReport,
  MachineReporter,
} from "./work/task-run/infra/machine-report";
export type { SlotPort } from "./work/worker-host/contracts/slot-port";
export { noopReporter } from "./work/task-run/contracts/work-reporter";
export type {
  WorkEvent,
  WorkReporter,
  WorkActivity,
} from "./work/task-run/contracts/work-reporter";
export { runWorkDryRun } from "./work/task-run/application/run-work-dry-run";
export { listProjectStepDefinitionsForDryRun } from "./work/task-run/application/list-dry-run-step-definitions";
export type {
  DryRunCredentialSource,
  HealthCheckOutcome,
  HealthCheckReport,
  McpHandshakeReport,
  WorkDryRunOptions,
  WorkDryRunReport,
  WorkDryRunScope,
} from "./work/task-run/application/run-work-dry-run";
export { runPipelineFirstStepDryRun } from "./work/task-run/application/run-pipeline-first-step-dry-run";
export {
  listPinnedStepDefinitionIds,
  readActivePipelineVersion,
  resolveStartStepDefinitionId,
} from "./work/task-run/application/pipeline-version-steps";
export type { ActivePipelineVersion } from "./work/task-run/application/pipeline-version-steps";
export type { PipelineFirstStepDryRunOptions } from "./work/task-run/application/run-pipeline-first-step-dry-run";
export { runPipelineHealthChecksDryRun } from "./work/task-run/application/run-pipeline-health-checks-dry-run";
export type {
  PipelineHealthChecksDryRunOptions,
  PipelineHealthDryRunReport,
} from "./work/task-run/application/run-pipeline-health-checks-dry-run";
export { listStepHealthCheckFindings } from "./work/task-run/application/pipeline-health-check-report";
export type {
  StepHealthCheckFinding,
  StepHealthCheckReport,
} from "./work/task-run/application/pipeline-health-check-report";
export { computeStudioSnapshot } from "./pipelines/pipeline-studio/application/compute-studio-snapshot";
export { runPipelineStudioServer } from "./pipelines/pipeline-studio/application/run-pipeline-studio-server";
export type {
  PipelineStudioServerHandle,
  RunPipelineStudioServerOptions,
} from "./pipelines/pipeline-studio/application/run-pipeline-studio-server";
export {
  SqliteLocalRuntimeSessionStore,
  getDefaultLocalRuntimeSessionDbPath,
} from "./work/task-run/infra/sqlite-local-runtime-session-store";
export type {
  LocalRuntimeSessionRecord,
  LocalRuntimeSessionStatus,
} from "./work/task-run/infra/sqlite-local-runtime-session-store";
export {
  DEFAULT_WORKER_INSTANCE,
  InvalidWorkerInstanceError,
  isValidWorkerInstanceName,
  resolveWorkerInstance,
} from "./work/worker-host/domain/worker-instance";
export {
  ensureWorkerInstanceDir,
  restrictFileMode,
  workerDiscoveryFilePath,
  workerInstanceDir,
  workerLogFilePath,
  workersRootDir,
  writePrivateFile,
} from "./work/worker-host/infra/worker-instance-paths";
export { SqliteWorkerSettingsStore } from "./work/worker-host/infra/sqlite-worker-settings-store";
export type { SqliteWorkerSettingsStoreOptions } from "./work/worker-host/infra/sqlite-worker-settings-store";
export type {
  SaveWorkerInstanceInput,
  UpsertWorkerProjectInput,
  WorkerInstanceSettings,
  WorkerProjectSettings,
  WorkerSettingsStore,
} from "./work/worker-host/contracts/worker-settings";
export { WorkerSupervisor } from "./work/worker-host/application/worker-supervisor";
export type {
  ActiveRunStatus,
  AddOrUpdateProjectOutcome,
  AddOrUpdateProjectResult,
  CreateProjectWorker,
  ProjectSettingsInput,
  RecentRunsSource,
  RemoveProjectResult,
  SupervisedProjectWorker,
  WorkerSupervisorOptions,
  WorkerSupervisorState,
  WorkerSupervisorStatus,
} from "./work/worker-host/application/worker-supervisor";
export {
  WorkerBaseUrlMismatchError,
  WorkerNotRunningError,
} from "./work/worker-host/domain/worker-supervisor-errors";
export {
  ProjectWorker,
  projectWorkerId,
} from "./work/worker-host/application/project-worker";
export type {
  ProjectWorkerDeps,
  ProjectWorkerStatus,
} from "./work/worker-host/application/project-worker";
export type {
  ProjectWorkerErrorReason,
  ProjectWorkerStateName,
} from "./work/worker-host/domain/project-worker-state";
export type {
  ProjectSlotUsage,
  SlotSnapshot,
} from "./work/worker-host/domain/slot-allocator";
export * from "./work/worker-host/control-api-exports";
