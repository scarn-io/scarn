import type { Info as ToolInfo } from "@opencode/plugin/promise/tool";
import type { PostApiTaskRunsByTaskRunIdPipelineDraftsResponse } from "@scarn/sdk/client";
import {
  loadCurrentExecutionInfo,
  type CurrentExecutionInfo,
} from "./_shared/current-execution";
import { resolveWorktree } from "./_shared/resolve-worktree";

export const SCARN_SAVE_PIPELINE_DRAFT_TOOL = "scarn-save-pipeline-draft";

export const NO_PIPELINE_DRAFT_GRANT_MESSAGE =
  "This Task may not save pipeline drafts: it has no `pipelineDraft:create` grant.";

export const NO_PIPELINE_DRAFT_API_MESSAGE =
  "Pipeline drafts can't be saved in this run: the worker gave no API access.";

export const NOT_A_CHAT_DRAFT_MESSAGE =
  "Only a Chat can save pipeline drafts, and this run is not a Chat.";

type SavedResult = PostApiTaskRunsByTaskRunIdPipelineDraftsResponse;

type Drafted = {
  key: string;
  version: number;
  status: string;
  base: number | null;
  saved: boolean;
};

const isRecord = (
  // eslint-disable-next-line local/no-unknown-parameter-type -- validates tool input
  value: unknown,
): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function inputRefusal(input: Record<string, unknown>): string | null {
  const { steps, pipeline, automation } = input;
  if (!Array.isArray(steps) || !steps.every(isRecord)) {
    return "Invalid input: `steps` must be an array of step definitions (use [] for none).";
  }
  for (const [name, value] of [
    ["pipeline", pipeline],
    ["automation", automation],
  ] as const) {
    if (value !== undefined && value !== null && !isRecord(value)) {
      return `Invalid input: \`${name}\` must be an object with \`base\` and \`document\`, or null.`;
    }
  }
  return null;
}

const baseText = (base: number | null) =>
  base === null ? "new" : `edits v${String(base)}`;

const draftedLine = (kind: string, drafted: Drafted) =>
  `- ${kind} ${drafted.key}: v${String(drafted.version)} ${drafted.status} (${baseText(drafted.base)}), ${drafted.saved ? "saved" : "unchanged"}`;

/** The saved bundle as a few lines: each item, then each warning. */
export function formatSavedDrafts(result: SavedResult): string {
  const drafted: [string, Drafted][] = [
    ...result.steps.map((step): [string, Drafted] => ["step", step]),
    ...(result.pipeline
      ? [["pipeline", result.pipeline] as [string, Drafted]]
      : []),
    ...(result.automation
      ? [["automation", result.automation] as [string, Drafted]]
      : []),
  ];
  const lines = [
    drafted.some(([, item]) => item.saved)
      ? "Saved as drafts. Nothing runs until a person saves them in the builder."
      : "Unchanged: this content was already the latest draft.",
    ...drafted.map(([kind, item]) => draftedLine(kind, item)),
  ];
  if (result.warnings.length > 0) {
    lines.push(
      "Warnings (they don't block saving):",
      ...result.warnings.map((warning) => `- ${warning}`),
    );
  }
  return lines.join("\n");
}

/** A refusal or failure from the API as readable text for the agent. */
export function formatDraftFailure(status: number, text: string): string {
  let problem: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(text);
    problem = isRecord(parsed) ? parsed : null;
  } catch {
    problem = null;
  }
  if (problem === null) {
    return `Saving the drafts failed (HTTP ${String(status)}): ${text}`;
  }
  const { code, detail, title, meta, errors } = problem;
  const lines = [
    `Saving the drafts failed (HTTP ${String(status)}${typeof code === "string" ? ` ${code}` : ""}): ${
      typeof detail === "string" && detail.length > 0
        ? detail
        : typeof title === "string"
          ? title
          : "no detail"
    }`,
  ];
  if (isRecord(meta) && Object.keys(meta).length > 0) {
    lines.push(`Details: ${JSON.stringify(meta)}`);
  }
  if (Array.isArray(errors)) {
    for (const error of errors) {
      if (isRecord(error)) {
        lines.push(`- ${String(error["path"])}: ${String(error["message"])}`);
      }
    }
  }
  lines.push("Nothing was saved.");
  return lines.join("\n");
}

/**
 * Saves a builder bundle as drafts of the run's chat's builder session.
 * Returns readable text in every case: never throws.
 */
export async function savePipelineDraft(
  input: Record<string, unknown>,
  directory: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const info = await loadCurrentExecutionInfo(await resolveWorktree(directory));
  if (!info.pipelineDraftCreate) {
    return NO_PIPELINE_DRAFT_GRANT_MESSAGE;
  }
  if (info.conversationId === null) {
    return NOT_A_CHAT_DRAFT_MESSAGE;
  }
  if (info.api === null) {
    return NO_PIPELINE_DRAFT_API_MESSAGE;
  }
  const refusal = inputRefusal(input);
  if (refusal !== null) {
    return refusal;
  }
  const { steps, pipeline, automation } = input;
  const url = `${info.api.baseUrl.replace(/\/+$/, "")}/api/task-runs/${encodeURIComponent(info.taskRunId)}/pipeline-drafts`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        claimToken: info.api.claimToken,
        steps,
        ...(pipeline === undefined ? {} : { pipeline }),
        ...(automation === undefined ? {} : { automation }),
      }),
    });
  } catch (error) {
    return `Saving the drafts failed: ${error instanceof Error ? error.message : String(error)}`;
  }
  const text = await response.text();
  if (!response.ok) {
    return formatDraftFailure(response.status, text);
  }
  try {
    return formatSavedDrafts(JSON.parse(text) as SavedResult);
  } catch {
    return `Saving the drafts failed: the API answered with something that isn't JSON: ${text}`;
  }
}

const baseProperty = {
  type: ["integer", "null"],
  description:
    "null creates this key; the key's active version number edits that version.",
};

const documentPart = (what: string) => ({
  type: ["object", "null"],
  description: `The ${what}, with its \`base\`. Omit or null for none.`,
  properties: {
    base: baseProperty,
    document: { type: "object", description: `The ${what} document.` },
  },
  required: ["base", "document"],
});

/**
 * The pipeline draft tools a run's Task may use: `scarn-save-pipeline-draft`
 * when it holds `pipelineDraft:create`. The server re-checks the grant.
 */
export function createPipelineDraftTools(
  directory: string,
  info: CurrentExecutionInfo | null,
): ToolInfo[] {
  return info?.pipelineDraftCreate === true
    ? [createScarnSavePipelineDraftTool(directory)]
    : [];
}

/** The `scarn-save-pipeline-draft` tool, bound to the plugin's directory. */
export function createScarnSavePipelineDraftTool(directory: string): ToolInfo {
  return {
    name: SCARN_SAVE_PIPELINE_DRAFT_TOOL,
    description:
      "Save a pipeline bundle (agent step definitions, a pipeline document and optionally a project automation document) as drafts of this chat's builder session. It saves drafts only: nothing goes live or runs until a person saves the session in the builder. Each item's `base` is what it builds on: null creates its key (refused if the project already has it with different content), and the key's active version number edits that version (refused if someone has changed it since). Saving the same content again stores nothing. Returns each item's draft version and the validators' warnings; a refusal comes back as its reason and details, with nothing saved.",
    input: {
      type: "object",
      properties: {
        steps: {
          type: "array",
          description:
            "Agent step definitions the pipeline uses, each with its `base`. [] for none.",
          items: {
            type: "object",
            properties: { base: baseProperty },
            required: ["base"],
          },
        },
        pipeline: documentPart("pipeline"),
        automation: documentPart("project automation"),
      },
      required: ["steps"],
    },
    options: { codemode: false },
    execute: async (input) => ({
      content: await savePipelineDraft(
        input as Record<string, unknown>,
        directory,
      ),
    }),
  };
}
