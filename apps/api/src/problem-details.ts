import {
  ElysiaError,
  ElysiaStatus,
  InternalServerError,
  InvalidCookie,
  NotFound,
  ParseError,
  ValidationError,
} from "elysia";
import { ManagedLoopbackCompletionFailedError } from "@scarn/core/connections/managed-mcp-connection/application/complete-managed-loopback-attempt";
import {
  ManagedConnectionNotReadyError,
  ManagedConnectionRequiresCliError,
} from "@scarn/core/connections/managed-mcp-connection/application/managed-connection-access";
import { ManagedConnectionIssuerChangedError } from "@scarn/core/connections/managed-mcp-connection/application/managed-mcp-server-prober";
import { ManagedRelayError } from "@scarn/core/connections/managed-mcp-connection/application/relay-managed-mcp-call";
import {
  CoreError,
  CoreValidationError,
  UsageLimitExceededError,
} from "@scarn/core/lib/errors";
import {
  StoreProjectFullError,
  StoreRunCallLimitError,
  StoreWritesRefusedError,
} from "@scarn/core/store/store-entry/domain/store-entry";
import {
  FilesAlreadyExistsError,
  FilesFileTooLargeError,
  FilesMoveTooLargeError,
  FilesNotFoundError,
  FilesProjectFullError,
  FilesRevisionConflictError,
  FilesRunCallLimitError,
  FilesSizeMismatchError,
  FilesUploadNotFoundError,
} from "@scarn/core/files/project-file/domain/project-file";
import { ConcurrencyGroupInUseError } from "@scarn/core/pipeline-definitions/concurrency-group/domain/concurrency-group-in-use-error";
import { ConcurrencyGroupScopeChangedError } from "@scarn/core/pipeline-definitions/concurrency-group/domain/concurrency-group-scope-changed-error";
import { EnvironmentInUseError } from "@scarn/core/pipeline-definitions/environment/domain/environment-in-use-error";
import { SlackChannelAlreadyMappedError } from "@scarn/core/integrations/project-integration/domain/slack-channel-already-mapped-error";
import {
  BuilderBundleConflictError,
  BuilderBundleStaleBaseError,
  BuilderBundleWorkItemAutomationError,
} from "@scarn/core/pipeline-definitions/builder/domain/builder-bundle-conflict-error";
import { ConcurrencyGroupFullError } from "@scarn/core/tasks/task/application/task-group";
import {
  LibraryOptionsInvalidError,
  LibraryPackageUnavailableError,
  LibraryStepUnsupportedError,
  SetupAutomationNotProjectScopeError,
  SetupKeyTakenError,
} from "@scarn/core/pipeline-definitions/setup/domain/setup-install-errors";
import {
  DefinitionOwnedBySetupError,
  SetupNotCustomError,
} from "@scarn/core/pipeline-definitions/setup/domain/setup-ownership-errors";
import {
  SetupHasDependentsError,
  SetupNotActiveError,
  SetupNotLibraryError,
  SetupOptionsStaleError,
  SetupRebuildBreaksDependentsError,
  SetupUpgradeRequiredError,
} from "@scarn/core/pipeline-definitions/setup/domain/setup-rebuild-errors";
import {
  SetupNotRenderableError,
  SetupNothingToRenderError,
} from "@scarn/core/pipeline-definitions/setup/domain/setup-code-errors";
import type { ApiErrorResponse } from "./contracts";

type ProblemDetailsOptions = {
  error: unknown;
  request: Request;
};

type ProblemClassification = Pick<
  ApiErrorResponse,
  "type" | "title" | "status"
>;

type Problem = ProblemClassification &
  Pick<ApiErrorResponse, "code" | "detail" | "errors">;

const PROBLEM_TYPE_BASE = "urn:problem-type:scarn:api";

const UNEXPECTED_ERROR_DETAIL = "An unexpected error occurred.";

const INTERNAL_SERVER_ERROR: ProblemClassification = {
  type: `${PROBLEM_TYPE_BASE}:internal-server-error`,
  title: "Internal Server Error",
  status: 500,
};

// eslint-disable-next-line local/no-unknown-parameter-type
function getErrorStatus(error: unknown): number | undefined {
  return typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : undefined;
}

// eslint-disable-next-line local/no-unknown-parameter-type
function getErrorCode(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

// eslint-disable-next-line local/no-unknown-parameter-type
function getErrorExpose(error: unknown): boolean | undefined {
  return typeof error === "object" &&
    error !== null &&
    "expose" in error &&
    typeof error.expose === "boolean"
    ? error.expose
    : undefined;
}

// eslint-disable-next-line local/no-unknown-parameter-type
function getErrorMessage(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "message" in error &&
    typeof error.message === "string"
    ? error.message
    : undefined;
}

// eslint-disable-next-line local/no-unknown-parameter-type
function getPublicErrorMessage(error: unknown): string | undefined {
  return getErrorExpose(error) === false ? undefined : getErrorMessage(error);
}

function getValidationErrors(
  error: ValidationError,
): ApiErrorResponse["errors"] {
  return error.all.map((issue: { path?: string; message: string }) => ({
    path: issue.path || "/",
    message: issue.message,
    summary: issue.message,
  }));
}

function describeValidationError(error: ValidationError): Problem {
  return {
    type: `${PROBLEM_TYPE_BASE}:validation`,
    title: "Unprocessable Content",
    status: 422,
    code: "VALIDATION",
    detail: "Request validation failed.",
    errors: getValidationErrors(error),
  };
}

function describeStatusResponse(status: number): Problem {
  return {
    type: `${PROBLEM_TYPE_BASE}:http-${String(status)}`,
    title: "Request Failed",
    status,
    code: String(status),
  };
}

/**
 * Maps Elysia's own errors onto the problem `type`/`code` vocabulary the
 * API published before Elysia 2, whose error classes carry lowercase slug
 * codes that must not leak into responses.
 */
function describeElysiaError(error: Error & { status?: number }): Problem {
  if (error instanceof NotFound) {
    return {
      type: `${PROBLEM_TYPE_BASE}:not-found`,
      title: "Not Found",
      status: 404,
      code: "NOT_FOUND",
      detail: error.message || "The requested resource was not found.",
    };
  }

  if (error instanceof ParseError) {
    return {
      type: `${PROBLEM_TYPE_BASE}:parse`,
      title: "Bad Request",
      status: 400,
      code: "PARSE",
      detail: "The request body could not be parsed.",
    };
  }

  if (error instanceof InvalidCookie && getErrorStatus(error) === 400) {
    return {
      type: `${PROBLEM_TYPE_BASE}:invalid-cookie-signature`,
      title: "Bad Request",
      status: 400,
      code: "INVALID_COOKIE_SIGNATURE",
      detail: error.message,
    };
  }

  if (error instanceof InternalServerError || (error.status ?? 500) >= 500) {
    return {
      ...INTERNAL_SERVER_ERROR,
      code: "INTERNAL_SERVER_ERROR",
      detail: UNEXPECTED_ERROR_DETAIL,
    };
  }

  const status = error.status ?? 500;
  return {
    type: `${PROBLEM_TYPE_BASE}:http-${String(status)}`,
    title: error.message || "Request Failed",
    status,
    code: String(status),
    detail: error.message || undefined,
  };
}

// eslint-disable-next-line local/no-unknown-parameter-type
function describeApplicationError(error: unknown): Problem {
  const errorStatus = getErrorStatus(error);
  const errorMessage = getPublicErrorMessage(error);
  const code = getErrorCode(error) ?? "UNKNOWN";
  const detail =
    errorStatus && errorMessage ? errorMessage : UNEXPECTED_ERROR_DETAIL;

  if (!errorStatus || (errorStatus >= 500 && !errorMessage)) {
    return { ...INTERNAL_SERVER_ERROR, code, detail };
  }

  return {
    type: `${PROBLEM_TYPE_BASE}:http-${String(errorStatus)}`,
    title: errorMessage || "Request Failed",
    status: errorStatus,
    code,
    detail,
  };
}

/**
 * Elysia wraps whatever a route's `parse` hook throws in a `ParseError`; a
 * `CoreError` the hook threw on purpose (a body over a route's cap) is the
 * error to report.
 */
// eslint-disable-next-line local/no-unknown-parameter-type
function unwrapParseHookError(error: unknown): unknown {
  return error instanceof ParseError && error.cause instanceof CoreError
    ? error.cause
    : error;
}

// eslint-disable-next-line local/no-unknown-parameter-type
function describeProblem(error: unknown): Problem {
  if (error instanceof ValidationError) return describeValidationError(error);
  if (error instanceof ElysiaStatus) {
    return describeStatusResponse(getErrorStatus(error) ?? 500);
  }
  if (error instanceof ElysiaError) return describeElysiaError(error);
  return describeApplicationError(error);
}

/** Only client-facing validation errors, store refusals (`{ current,
 * limit }` for a full project or a usage cap, `{ limit }` for a run's call
 * limit), Files refusals (path, revisions, sizes, limits), concurrency group drops (`meta.group`
 * `{ kind, name, scope }` naming the full group, `meta.heldBy` its holders'
 * Task IDs, plus `meta.stepKey` / `meta.scheduleId` for a step / schedule
 * group), scope changes and in-use deletes, builder bundle conflicts
 * (`meta.kind`, `meta.key`), Slack channels mapped elsewhere
 * (`meta.project` only for its members), not-ready managed connections, CLI-only sign-ins, changed custom-server
 * issuers and failed loopback completions carry their
 * structured `meta` to the response; other errors' meta may hold internal
 * identifiers. */
// eslint-disable-next-line local/no-unknown-parameter-type
function getPublicErrorMeta(error: unknown): ApiErrorResponse["meta"] {
  return error instanceof CoreValidationError ||
    error instanceof ConcurrencyGroupFullError ||
    error instanceof ConcurrencyGroupScopeChangedError ||
    error instanceof ConcurrencyGroupInUseError ||
    error instanceof EnvironmentInUseError ||
    error instanceof SlackChannelAlreadyMappedError ||
    error instanceof BuilderBundleConflictError ||
    error instanceof BuilderBundleStaleBaseError ||
    error instanceof BuilderBundleWorkItemAutomationError ||
    error instanceof SetupKeyTakenError ||
    error instanceof DefinitionOwnedBySetupError ||
    error instanceof SetupNotCustomError ||
    error instanceof SetupNotLibraryError ||
    error instanceof SetupNotActiveError ||
    error instanceof SetupNothingToRenderError ||
    error instanceof SetupNotRenderableError ||
    error instanceof SetupUpgradeRequiredError ||
    error instanceof SetupOptionsStaleError ||
    error instanceof SetupRebuildBreaksDependentsError ||
    error instanceof SetupHasDependentsError ||
    error instanceof SetupAutomationNotProjectScopeError ||
    error instanceof LibraryOptionsInvalidError ||
    error instanceof LibraryPackageUnavailableError ||
    error instanceof LibraryStepUnsupportedError ||
    error instanceof ManagedConnectionNotReadyError ||
    error instanceof ManagedConnectionRequiresCliError ||
    error instanceof ManagedConnectionIssuerChangedError ||
    error instanceof ManagedRelayError ||
    error instanceof ManagedLoopbackCompletionFailedError ||
    error instanceof StoreProjectFullError ||
    error instanceof StoreRunCallLimitError ||
    isFilesRefusal(error)
    ? error.meta
    : error instanceof UsageLimitExceededError
      ? getUsageLimitMeta(error)
      : undefined;
}

/** Files refusals' meta holds only the caller's own paths, revisions and limits. */
// eslint-disable-next-line local/no-unknown-parameter-type
function isFilesRefusal(error: unknown): error is CoreError {
  return (
    error instanceof FilesAlreadyExistsError ||
    error instanceof FilesRevisionConflictError ||
    error instanceof FilesNotFoundError ||
    error instanceof FilesUploadNotFoundError ||
    error instanceof FilesFileTooLargeError ||
    error instanceof FilesProjectFullError ||
    error instanceof FilesMoveTooLargeError ||
    error instanceof FilesRunCallLimitError ||
    error instanceof FilesSizeMismatchError
  );
}

/** A usage refusal's kind, period and `{ current, limit }`, without the org's ID. */
function getUsageLimitMeta(
  error: UsageLimitExceededError,
): ApiErrorResponse["meta"] {
  return Object.fromEntries(
    Object.entries(error.meta ?? {}).filter(([key]) => key !== "orgId"),
  );
}

/** A refused store batch lists each failing write as `failures`. */
// eslint-disable-next-line local/no-unknown-parameter-type
function getFailures(error: unknown): ApiErrorResponse["failures"] {
  return error instanceof StoreWritesRefusedError
    ? error.refusals.map(({ key, code }) => ({ key, code }))
    : undefined;
}

/** A `CoreError` asking the client to back off sets `meta.retryAfterSeconds`. */
// eslint-disable-next-line local/no-unknown-parameter-type
export function getRetryAfterSeconds(error: unknown): number | undefined {
  if (!(error instanceof CoreError)) return undefined;
  const value = error.meta?.["retryAfterSeconds"];
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.ceil(value)
    : undefined;
}

export function createProblemDetails({
  error: thrown,
  request,
}: ProblemDetailsOptions): ApiErrorResponse {
  const error = unwrapParseHookError(thrown);
  const { type, title, status, code, detail, errors } = describeProblem(error);

  return {
    type,
    title,
    status,
    detail,
    instance: new URL(request.url).pathname,
    code,
    errors,
    failures: getFailures(error),
    meta: getPublicErrorMeta(error),
  };
}
