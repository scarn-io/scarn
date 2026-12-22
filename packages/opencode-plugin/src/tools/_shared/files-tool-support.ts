import { realpath } from "node:fs/promises";
import path from "node:path";
import {
  FILES_ERROR_CODES,
  filesGrantsCover,
  type FilesAction,
} from "@scarn/sdk/definitions/steps/files-limits";
import {
  loadCurrentExecutionInfo,
  type CurrentExecutionApi,
  type FilesGrant,
} from "./current-execution";
import { resolveWorktree } from "./resolve-worktree";

/** The most characters a files tool returns; longer output is cut with a note. */
export const FILES_TOOL_MAX_OUTPUT_CHARS = 50_000;

export const NO_FILES_GRANTS_MESSAGE =
  "This step holds no files grants, so it can't use the project's Files.";

export const NO_FILES_API_MESSAGE =
  "Project files can't be reached in this run: the worker gave no API access.";

/** Whether some grant allows `action` in its folder. */
export function filesGrantsAllowSomewhere(
  grants: readonly FilesGrant[],
  action: FilesAction,
): boolean {
  return grants.some((grant) => filesGrantsCover([grant], action, grant.path));
}

export type FilesToolContext = {
  worktree: string;
  taskRunId: string;
  api: CurrentExecutionApi;
  grants: FilesGrant[];
  fetch: typeof fetch;
};

/**
 * Loads what a files tool needs: the worktree, the run, its API access and
 * files grants, or a refusal message when the run has none of them.
 */
export async function loadFilesToolContext(
  directory: string,
  fetchImpl: typeof fetch,
): Promise<FilesToolContext | string> {
  const worktree = await resolveWorktree(directory);
  const info = await loadCurrentExecutionInfo(worktree);
  if (info.filesGrants.length === 0) {
    return NO_FILES_GRANTS_MESSAGE;
  }
  if (info.api === null) {
    return NO_FILES_API_MESSAGE;
  }
  return {
    worktree,
    taskRunId: info.taskRunId,
    api: info.api,
    grants: info.filesGrants,
    fetch: fetchImpl,
  };
}

export type FilesProblem = {
  status: number;
  code: string | null;
  detail: string;
  meta: Record<string, unknown>;
};

export type FilesCallResult<T> =
  { ok: true; value: T } | { ok: false; problem: FilesProblem };

/**
 * Posts one claim-authorized files call to the run's `route` and returns its
 * parsed body, or the API's problem: never throws.
 */
export async function postFilesCall<T>(
  context: FilesToolContext,
  route: string,
  body: Record<string, unknown>,
): Promise<FilesCallResult<T>> {
  const url = `${context.api.baseUrl.replace(/\/+$/, "")}/api/task-runs/${encodeURIComponent(context.taskRunId)}/${route}`;
  let response: Response;
  try {
    response = await context.fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ claimToken: context.api.claimToken, ...body }),
    });
  } catch (error) {
    return failure(
      0,
      `the API couldn't be reached: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const text = await response.text();
  if (!response.ok) {
    return { ok: false, problem: parseProblem(response.status, text) };
  }
  try {
    return { ok: true, value: JSON.parse(text) as T };
  } catch {
    return failure(
      response.status,
      `the API answered with something that isn't JSON: ${text}`,
    );
  }
}

function failure(
  status: number,
  detail: string,
): { ok: false; problem: FilesProblem } {
  return { ok: false, problem: { status, code: null, detail, meta: {} } };
}

function parseProblem(status: number, text: string): FilesProblem {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const { detail, title, code, meta, error } = parsed as Record<
        string,
        unknown
      >;
      const message = [detail, title, error].find(
        (value): value is string => typeof value === "string" && value !== "",
      );
      return {
        status,
        code: typeof code === "string" ? code : null,
        detail: message ?? text,
        meta:
          meta && typeof meta === "object" && !Array.isArray(meta)
            ? (meta as Record<string, unknown>)
            : {},
      };
    }
  } catch {
    // not a problem document
  }
  return { status, code: null, detail: text || "no details", meta: {} };
}

/**
 * A refusal the agent can act on: what failed, the API's code and detail,
 * and what to do next for the refusals that have a next step.
 */
export function filesProblemMessage(
  verb: string,
  problem: FilesProblem,
  context: Pick<FilesToolContext, "grants">,
  path?: string,
): string {
  const where =
    problem.status === 0
      ? ""
      : ` (HTTP ${String(problem.status)}${problem.code === null ? "" : ` ${problem.code}`})`;
  const hint = problemHint(problem, context.grants, path);
  return `${verb} failed${where}: ${problem.detail}${hint === null ? "" : `\n${hint}`}`;
}

function problemHint(
  problem: FilesProblem,
  grants: readonly FilesGrant[],
  path: string | undefined,
): string | null {
  const canOverwrite =
    path !== undefined && filesGrantsCover(grants, "overwrite", path);
  switch (problem.code) {
    case FILES_ERROR_CODES.alreadyExists:
      return "This step may only create new files there: write to a path that doesn't exist yet.";
    case FILES_ERROR_CODES.revisionConflict:
      if (problem.meta["expected"] === 0) {
        return canOverwrite
          ? "A file already exists there. To replace it, read it with `scarn-files-read` and pass the revision you got as `ifRevision`."
          : "A file already exists there, and this step may only create new files there: write to a path that doesn't exist yet.";
      }
      return "The file changed since you read it. Read it again with `scarn-files-read` and use its current revision as `ifRevision`.";
    case FILES_ERROR_CODES.grantMissing:
      return `This step's files grants don't allow that there. It may use: ${grants
        .map(
          (grant) =>
            `${grant.action}${grant.action === "write" && grant.overwrite === true ? " (overwrite)" : ""} under ${grant.path}`,
        )
        .join(", ")}.`;
    case FILES_ERROR_CODES.notFound:
      return "Use `scarn-files-list` to see what exists.";
    default:
      return null;
  }
}

/** Cuts `text` to the output cap, saying how much was left out. */
export function capOutput(text: string): string {
  if (text.length <= FILES_TOOL_MAX_OUTPUT_CHARS) {
    return text;
  }
  return `${text.slice(0, FILES_TOOL_MAX_OUTPUT_CHARS)}\n… (output cut at ${String(FILES_TOOL_MAX_OUTPUT_CHARS)} characters of ${String(text.length)})`;
}

/**
 * Resolves a worktree-relative (or absolute) local path, or a refusal when
 * it leads outside the worktree, following symlinks of the part that exists.
 */
export async function resolveInWorktree(
  worktree: string,
  localPath: string,
): Promise<{ absolute: string } | string> {
  const refusal = `\`${localPath}\` is outside the worktree; use a path inside it.`;
  const root = await realpath(worktree).catch(() => path.resolve(worktree));
  const absolute = path.resolve(worktree, localPath);
  if (!isInside(path.resolve(worktree), absolute)) {
    return refusal;
  }
  let existing = absolute;
  for (;;) {
    const real = await realpath(existing).catch(() => null);
    if (real !== null) {
      return isInside(root, real) ? { absolute } : refusal;
    }
    const parent = path.dirname(existing);
    if (parent === existing) {
      return refusal;
    }
    existing = parent;
  }
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative !== "" &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

// eslint-disable-next-line local/no-unknown-parameter-type -- validates tool input
export function isProjectPathInput(value: unknown): value is string {
  return typeof value === "string" && value.startsWith("/");
}

// eslint-disable-next-line local/no-unknown-parameter-type -- validates tool input
export function isRevisionInput(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}
