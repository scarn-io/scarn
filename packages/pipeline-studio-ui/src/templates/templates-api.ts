import type { Grant } from "@scarn/sdk/steps";
import type { EnvVarSpec } from "@scarn/shared-core/environment";
import type { PipelineGraphSnapshot } from "../graph/studio-graph-types";

/**
 * Typed client for the studio server's library endpoints (see
 * `@scarn/worker`'s `run-pipeline-studio-server.ts`). The shapes mirror the
 * server's `list-library-entries.ts`, `build-library-entry-preview.ts` and
 * `use-library-entry.ts`; the UI never imports `@scarn/worker`.
 */

/** One top-level option of a library entry. A `json` value is typed as JSON. */
export type TemplateParameter = {
  key: string;
  label: string;
  description?: string | null;
  type: "text" | "textarea" | "json";
  required: boolean;
  placeholder?: string | null;
};

export type TemplateEntryKind = "pipeline" | "automation";

/** What the written module default-exports, and its base key. */
export type TemplateEntry = {
  kind: TemplateEntryKind;
  key: string;
};

/** The names the entry's default base key collides with in the builder directory right now. */
export type TemplateConflicts = {
  baseKeyTaken: boolean;
  takenStepKeys: string[];
  /** The base key a Use with none picked writes: the default, or the next free `-N`. */
  nextBaseKey: string;
};

export type PipelineTemplateCard = {
  key: string;
  /** `<publisher>/<key>`. */
  ref: string;
  name: string;
  pitch: string;
  tags: string[];
  entry: TemplateEntry;
  /** Steps the written module exports. */
  stepCount: number;
  parameters: TemplateParameter[];
  conflicts: TemplateConflicts;
};

type TemplateStepRepoBranches = {
  baseBranch?: string | null;
};

export type TemplateStepRepoAccess =
  | ({ mode: "readOnly" } & TemplateStepRepoBranches)
  | { mode: "commit"; sha: string }
  | ({
      mode: "readWrite";
      message?: string | null;
      onPushFailure?: "fail" | "warn";
      workBranch?: { kind: "create" } | { kind: "base" };
    } & TemplateStepRepoBranches);

export type TemplateStepPreview = {
  key: string;
  name: string;
  description: string | null;
  prompt: string | null;
  environment:
    | null
    | {
        kind: "inline";
        runtime?:
          | { kind: "host" }
          | { kind: "devcontainer"; config?: string }
          | { kind: "managed"; id: string }
          | { kind: "image"; ref: string };
        envJson?: EnvVarSpec[] | null;
      }
    | { kind: "named"; name: string };
  repo: TemplateStepRepoAccess | null;
  grants: Grant[];
  turns: { until: "finished"; max: number } | null;
  inputSchema: Record<string, unknown> | null;
  resultSchema: Record<string, unknown> | null;
};

export type TemplatePreview = {
  /** `null` for an automation entry, or when the entry failed to build. */
  pipeline: PipelineGraphSnapshot | null;
  steps: TemplateStepPreview[];
  errors: string[];
};

export type TemplateDetail = PipelineTemplateCard & {
  descriptionMarkdown: string;
  stepKeys: string[];
  preview: TemplatePreview;
};

export type UseTemplateResult =
  | { status: "ok"; file: string; entry: TemplateEntry }
  | { status: "keysTaken"; error: string; takenKeys: string[] }
  | { status: "invalidOptions"; error: string }
  | { status: "error"; httpStatus: number; error: string };

/** A non-2xx response the caller didn't expect, with the server's `error` text. */
export class TemplatesApiError extends Error {
  constructor(
    readonly httpStatus: number,
    message: string,
  ) {
    super(message);
    this.name = "TemplatesApiError";
  }
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as {
    error?: unknown;
  } | null;
  return typeof body?.error === "string"
    ? body.error
    : `Request failed with status ${String(response.status)}.`;
}

export async function fetchTemplates(
  signal?: AbortSignal,
): Promise<PipelineTemplateCard[]> {
  const response = await fetch("/api/library", { signal });
  if (!response.ok) {
    throw new TemplatesApiError(response.status, await readError(response));
  }
  return (await response.json()) as PipelineTemplateCard[];
}

/** `null` when the server has no library entry with this key (404). */
export async function fetchTemplate(
  key: string,
  signal?: AbortSignal,
): Promise<TemplateDetail | null> {
  const response = await fetch(`/api/library/${encodeURIComponent(key)}`, {
    signal,
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new TemplatesApiError(response.status, await readError(response));
  }
  return (await response.json()) as TemplateDetail;
}

/**
 * Writes the entry's module into the builder directory. Expected refusals
 * (409 keys taken, 422 bad options or base key) come back as results, not
 * exceptions; anything else is `status: "error"`.
 */
export async function postUseTemplate(
  key: string,
  body: { baseKey?: string; options: Record<string, unknown> },
): Promise<UseTemplateResult> {
  const response = await fetch(`/api/library/${encodeURIComponent(key)}/use`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (response.ok) {
    const result = (await response.json()) as {
      file: string;
      entry: TemplateEntry;
    };
    return { status: "ok", file: result.file, entry: result.entry };
  }
  if (response.status === 409) {
    const result = (await response.json()) as {
      error: string;
      takenKeys: string[];
    };
    return {
      status: "keysTaken",
      error: result.error,
      takenKeys: result.takenKeys,
    };
  }
  if (response.status === 422) {
    return { status: "invalidOptions", error: await readError(response) };
  }
  return {
    status: "error",
    httpStatus: response.status,
    error: await readError(response),
  };
}
