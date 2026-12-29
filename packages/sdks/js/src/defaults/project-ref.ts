import type { ScarnClient } from "../generated";
import { parseProjectRef } from "./project-config";
import { ScarnError } from "../errors";

export interface ResolvedProjectRef {
  id: string;
  owner: string;
  slug: string;
}

export type ProjectRefErrorKind =
  "invalid" | "not_found" | "forbidden" | "unauthenticated" | "failed";

const PROJECT_REF_ERROR_CODES: Record<ProjectRefErrorKind, string> = {
  invalid: "PROJECT_REF_INVALID",
  not_found: "PROJECT_REF_NOT_FOUND",
  forbidden: "PROJECT_REF_FORBIDDEN",
  unauthenticated: "PROJECT_REF_UNAUTHENTICATED",
  failed: "PROJECT_REF_FAILED",
};

/**
 * A failure to turn `owner/slug` into a project. The message names the ref and
 * the denied action, never a UUID, so it can be shown as-is.
 */
export class ProjectRefError extends ScarnError {
  public constructor(
    public readonly kind: ProjectRefErrorKind,
    public readonly ref: string,
    message: string,
  ) {
    super(PROJECT_REF_ERROR_CODES[kind], message);
    this.name = "ProjectRefError";
  }
}

/** `client` authenticates its own requests (see `createScarnClient`'s `fetch`). */
export interface ResolveProjectRefOptions {
  /**
   * What the caller is about to do, phrased to complete "You don't have
   * permission to …" — e.g. `"push pipelines to"`, `"run work for"`.
   * Defaults to `"view"`.
   */
  action?: string;
}

export const PROJECT_REF_FORMAT_HINT =
  'Expected "<owner>/<project-slug>", e.g. "acme/web-app".';

/**
 * Resolves a `owner/slug` project ref to its id via
 * `GET /api/projects/resolve`. Every command that takes a project calls this
 * once, up front, and passes the id downstream.
 */
export async function resolveProjectRef(
  client: ScarnClient,
  ref: string,
  { action = "view" }: ResolveProjectRefOptions = {},
): Promise<ResolvedProjectRef> {
  const parsed = parseProjectRef(ref);
  if (!parsed) {
    throw new ProjectRefError(
      "invalid",
      ref,
      `"${ref}" is not a valid project. ${PROJECT_REF_FORMAT_HINT}`,
    );
  }

  const { data, error, response } = await client.projects.resolveProjectBySlug({
    query: { username: parsed.owner, slug: parsed.slug },
  });

  if (data) {
    return { id: data.id, owner: parsed.owner, slug: parsed.slug };
  }

  const status = response.status;
  if (status === 404) {
    throw new ProjectRefError(
      "not_found",
      ref,
      `No project ${ref}. Check "project" in .scarn/scarn.jsonc — the owner may have renamed their username.`,
    );
  }
  if (status === 403) {
    throw new ProjectRefError(
      "forbidden",
      ref,
      `You don't have permission to ${action} ${ref}.`,
    );
  }
  if (status === 401) {
    throw new ProjectRefError(
      "unauthenticated",
      ref,
      `Not signed in, so ${ref} can't be looked up. Run \`scarn auth login\` first.`,
    );
  }
  const detail =
    (error as { detail?: string; title?: string } | undefined)?.detail ??
    (error as { title?: string } | undefined)?.title ??
    `HTTP ${String(status)}`;
  throw new ProjectRefError(
    "failed",
    ref,
    `Could not look up project ${ref}: ${detail}`,
  );
}
