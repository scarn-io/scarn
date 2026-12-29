import { ApiTokenAuthError } from "@scarn/sdk/auth";
import { ProjectRefError, type ProjectRefErrorKind } from "@scarn/sdk/defaults";
import {
  CoreError,
  SDK_VERSION_UNSUPPORTED,
  SetupErrorCodes,
} from "@scarn/worker";

/**
 * Every classified early exit of a command (onboarding, reads, and the safe
 * actions' `action_*` codes), as reported on `cli_command_failed`. A closed vocabulary
 * so failure-mix dashboards group cleanly; the human-readable message is never
 * sent, since it can carry local paths or remote URLs.
 */
export const CLI_ERROR_CODES = [
  "not_in_git_repo",
  "no_origin_remote",
  "not_signed_in_noninteractive",
  "session_invalid",
  "device_login_expired",
  "device_login_denied",
  "device_login_failed",
  "runtime_download_failed",
  "no_tty",
  "opencode_login_failed",
  "project_handoff_unresolved",
  "project_handoff_noninteractive",
  "no_project_id",
  "no_owner_username",
  "invalid_project_ref",
  "project_not_found",
  "project_forbidden",
  "project_lookup_failed",
  "no_work_item",
  "work_item_create_failed",
  "no_package_manager",
  "builder_install_failed",
  "run_queue_failed",
  "push_failed",
  "sdk_version_unsupported",
  "push_connection_url_mismatch",
  "pipeline_file_unreadable",
  "pipeline_invalid",
  "pipeline_not_found",
  "pipeline_publish_failed",
  "pipeline_list_failed",
  "automation_request_failed",
  "automation_schedule_busy",
  "build_failed",
  "build_check_failed",
  "designer_exited_nonzero",
  "invalid_usage",
  "confirmation_required",
  "work_item_lookup_failed",
  "body_unreadable",
  "action_not_found",
  "action_forbidden",
  "action_conflict",
  "action_rejected",
  "action_failed",
  "worker_already_running",
  "worker_start_failed",
  "worker_base_url_mismatch",
  "worker_not_running",
  "worker_version_mismatch",
  "worker_unresponsive",
  "worker_request_failed",
  "mcp_server_not_found",
  "mcp_pull_failed",
  "mcp_tools_drift",
  "loopback_port_in_use",
  "loopback_timeout",
  "loopback_cancelled",
  "connection_not_found",
  "connection_request_failed",
  "connection_completion_failed",
  "connection_client_required",
  "connection_key_invalid",
  "connection_definition_invalid",
  "connection_tool_error",
  "store_entry_not_found",
  "store_write_refused",
  "store_request_failed",
  "file_not_found",
  "file_exists",
  "file_write_refused",
  "files_request_failed",
] as const;

export type CliErrorCode = (typeof CLI_ERROR_CODES)[number];

/**
 * A CLI-owned failure carrying its {@link CliErrorCode}, and the process exit
 * code it ends the command with (1 unless the error says otherwise).
 */
export class CliError extends Error {
  public readonly exitCode: number;

  public constructor(
    public readonly code: CliErrorCode,
    message: string,
    options?: ErrorOptions & { exitCode?: number | undefined },
  ) {
    super(message, options);
    this.name = "CliError";
    this.exitCode = options?.exitCode ?? 1;
  }
}

/**
 * A command line yargs rejected before any handler ran (unknown command or
 * flag, missing argument). `command` is the matched command path, made only of
 * declared command names, so it is safe to report.
 */
export class CliUsageError extends CliError {
  public constructor(
    public readonly command: string,
    message: string,
  ) {
    super("invalid_usage", message);
    this.name = "CliUsageError";
  }
}

const CODE_BY_WORKER_CODE: Record<
  (typeof SetupErrorCodes)[keyof typeof SetupErrorCodes],
  CliErrorCode
> = {
  [SetupErrorCodes.NotInGitRepository]: "not_in_git_repo",
  [SetupErrorCodes.NoOriginRemote]: "no_origin_remote",
  [SetupErrorCodes.NotSignedIn]: "not_signed_in_noninteractive",
  [SetupErrorCodes.NoInteractiveTerminal]: "no_tty",
  [SetupErrorCodes.DeviceLoginExpired]: "device_login_expired",
  [SetupErrorCodes.DeviceLoginDenied]: "device_login_denied",
  [SetupErrorCodes.DeviceLoginFailed]: "device_login_failed",
  [SetupErrorCodes.NoOwnerUsername]: "no_owner_username",
};

const CODE_BY_PROJECT_REF_KIND: Record<ProjectRefErrorKind, CliErrorCode> = {
  invalid: "invalid_project_ref",
  not_found: "project_not_found",
  forbidden: "project_forbidden",
  unauthenticated: "not_signed_in_noninteractive",
  failed: "project_lookup_failed",
};

const isWorkerSetupCode = (
  code: string,
): code is keyof typeof CODE_BY_WORKER_CODE => code in CODE_BY_WORKER_CODE;

const MAX_CAUSE_DEPTH = 5;

/**
 * The {@link CliErrorCode} for a thrown value: a {@link CliError}'s own code,
 * a {@link ProjectRefError}'s kind, an unsupported installed `@scarn/sdk`, or the mapped code of a worker setup error (matched on its `code`, never its
 * message). Follows `cause` so a wrapped failure keeps its classification.
 */
// eslint-disable-next-line local/no-unknown-parameter-type -- error boundary: caught values are `unknown`
export function classifyCliError(error: unknown): CliErrorCode | "unknown" {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (current instanceof CliError) {
      return current.code;
    }
    if (current instanceof ProjectRefError) {
      return CODE_BY_PROJECT_REF_KIND[current.kind];
    }
    if (
      current instanceof CoreError &&
      current.code === SDK_VERSION_UNSUPPORTED
    ) {
      return "sdk_version_unsupported";
    }
    if (current instanceof CoreError && isWorkerSetupCode(current.code)) {
      return CODE_BY_WORKER_CODE[current.code];
    }
    if (!(current instanceof Error)) {
      return "unknown";
    }
    current = current.cause;
  }
  return "unknown";
}

/**
 * The error a command failure is reported as: an {@link ApiTokenAuthError}
 * anywhere in the `cause` chain (the API refused the profile's session while
 * minting an API token) becomes a `session_invalid` {@link CliError} telling
 * the user to log in again; anything else is returned as is.
 */
// eslint-disable-next-line local/no-unknown-parameter-type -- error boundary: caught values are `unknown`
export function toReportedCliError(error: unknown): unknown {
  let current: unknown = error;
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (current instanceof CliError) {
      return error;
    }
    if (current instanceof ApiTokenAuthError) {
      return new CliError(
        "session_invalid",
        `Your session for ${current.baseUrl} is no longer valid. Run \`scarn auth login\`.`,
        { cause: error },
      );
    }
    if (!(current instanceof Error)) {
      return error;
    }
    current = current.cause;
  }
  return error;
}
