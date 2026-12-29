import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Info as ToolInfo } from "@opencode/plugin/promise/tool";
import { buildGrantRequestPath } from "../task-files/grant-request-file";
import {
  filesGrantSchema,
  grantRequestSchema,
  grantSchema,
  repoWriteGrantSchema,
  type GrantRequest,
  type RequestedGrant,
} from "@scarn/shared-core/task-files";
import { filesGrantsCover } from "@scarn/sdk/steps/files-limits";
import { grantSentence } from "@scarn/sdk/steps/work-item-features";
import {
  loadCurrentExecutionInfo,
  type CurrentExecutionInfo,
  type FilesGrant,
  type Grant,
  type GrantAction,
  type GrantScope,
} from "./_shared/current-execution";
import { invalidInputMessage } from "./_shared/work-item-tool-support";
import { resolveWorktree } from "./_shared/resolve-worktree";

export const SCARN_REQUEST_ACCESS_TOOL = "scarn-request-access";

export const REQUEST_RECORDED_MESSAGE =
  "Request recorded. End your turn now with one short message saying what you need and why. The Task waits until a person answers.";

export const NO_TURNS_LEFT_MESSAGE =
  "No turns are left in this step, so nobody can answer a request. Finish with the tools you have.";

/** The grants a Task's agent may ask for: every action and scope but `update` on `project`. */
const REQUESTABLE: readonly { action: GrantAction; scope: GrantScope }[] = [
  { action: "read", scope: "self" },
  { action: "read", scope: "children" },
  { action: "read", scope: "project" },
  ...(["update", "comment", "label", "block", "close"] as const).flatMap(
    (action) =>
      (["self", "children"] as const).map((scope) => ({ action, scope })),
  ),
  { action: "create", scope: "children" },
  { action: "create", scope: "project" },
];

const NEEDS_LABELS: ReadonlySet<GrantAction> = new Set(["label", "create"]);

function requestableLine({
  action,
  scope,
}: {
  action: GrantAction;
  scope: GrantScope;
}): string {
  const sentence = grantSentence({
    resource: "workItem",
    action,
    scope,
  } as Grant);
  const note = NEEDS_LABELS.has(action) ? " Name the `labels`." : "";
  return `- \`${action}\` on \`${scope}\`: ${sentence}${note}`;
}

const REPO_WRITE_SENTENCE = "Push to the project's repo.";

const REPO_WRITE_LINE = `- \`write\` on \`repo\` (\`resource: "repo"\`, scope \`self\`): ${REPO_WRITE_SENTENCE} Ask for it when you need to push and can't.`;

const FILES_LINES: readonly string[] = [
  '- `read`, `write` or `delete` on a folder of the project\'s Files (`resource: "files"`, a `path` such as `/reports` or `/`, no `scope`): the folder and everything below it, outside `/runs`. `read` lists and reads files. `write` also creates new files; add `overwrite: true` to replace existing ones too. `delete` also moves, replaces and deletes files.',
];

/** What the run knows about itself that decides what it may ask for. */
export type RequestAccessContext = Pick<
  CurrentExecutionInfo,
  "grants" | "filesGrants" | "repoWrite" | "conversationId"
>;

/**
 * What the agent may ask for: a chat only the repo grant, its work item
 * access coming from its chat config; any other Task the work item grants
 * in `REQUESTABLE` and files grants too. The repo grant only while it isn't
 * held.
 */
export function requestableGrants(context: RequestAccessContext): {
  workItems: boolean;
  files: boolean;
  repo: boolean;
} {
  return {
    workItems: context.conversationId === null,
    files: context.conversationId === null,
    repo: !context.repoWrite,
  };
}

/** Whether the agent has anything left to ask for. */
export function canRequestAccess(context: RequestAccessContext): boolean {
  const offered = requestableGrants(context);
  return offered.workItems || offered.files || offered.repo;
}

const TASK_INTRO =
  "Ask a person for more access when your tools don't allow something you need. Give the grants you need and why; then end your turn. The Task waits until a person answers, and the next turn has the tools that were approved. A second call before you end your turn replaces the first.";

const CHAT_INTRO =
  "Ask a person for more access when your tools don't allow something you need. Give the grants you need and why; then end your turn. If a person approves, a new turn starts holding what they approved. A second call before you end your turn replaces the first.";

/** The tool's description: what it does, what may be asked for, and what is held. */
export function requestAccessDescription(
  context: RequestAccessContext,
): string {
  const offered = requestableGrants(context);
  const held = [
    ...context.grants.map(grantSentence),
    ...context.filesGrants.map(grantSentence),
    ...(context.repoWrite ? [REPO_WRITE_SENTENCE] : []),
  ];
  return [
    context.conversationId === null ? TASK_INTRO : CHAT_INTRO,
    "",
    "You may ask for:",
    ...(offered.repo ? [REPO_WRITE_LINE] : []),
    ...(offered.workItems
      ? [
          ...REQUESTABLE.map(requestableLine),
          "",
          'Work item grants take `resource: "workItem"`, the default. `create` on `project` may also take a `keyPrefix`.',
        ]
      : []),
    ...(offered.files ? FILES_LINES : []),
    "",
    "You already hold:",
    ...(held.length === 0
      ? ["- Nothing."]
      : held.map((sentence) => `- ${sentence}`)),
  ].join("\n");
}

type RequestAccessInput = { reason?: unknown; grants?: unknown };

type GrantInput = {
  resource?: unknown;
  action?: unknown;
  scope?: unknown;
  labels?: unknown;
  keyPrefix?: unknown;
  path?: unknown;
  overwrite?: unknown;
};

/** Whether `held` already cover all `grant` allows on its folder. */
function filesGrantHeld(
  held: readonly FilesGrant[],
  grant: FilesGrant,
): boolean {
  if (grant.action === "delete") {
    return filesGrantsCover(held, "delete", grant.path);
  }
  if (grant.action === "write") {
    return filesGrantsCover(
      held,
      grant.overwrite === true ? "overwrite" : "write",
      grant.path,
    );
  }
  return filesGrantsCover(held, "read", grant.path);
}

function parseRequestedFilesGrant(
  entry: GrantInput,
  index: number,
  context: RequestAccessContext,
): FilesGrant | string {
  if (!requestableGrants(context).files) {
    return invalidInputMessage(
      "A chat may only ask for write on repo; it can't use project files.",
    );
  }
  const parsed = filesGrantSchema.safeParse(entry);
  if (!parsed.success) {
    return notAskable(
      index,
      parsed.error.issues.map((issue) => issue.message).join("; "),
    );
  }
  const grant = parsed.data;
  if (filesGrantHeld(context.filesGrants, grant)) {
    return `You already hold this: ${grantSentence(grant)} Ask only for what you don't have.`;
  }
  return grant;
}

/** Whether `held` already covers all of `grant`, so the server would drop it. */
function isHeld(held: readonly Grant[], grant: Grant): boolean {
  const existing = held.find(
    (candidate) =>
      candidate.resource === grant.resource &&
      candidate.action === grant.action &&
      ("scope" in candidate ? candidate.scope : undefined) ===
        ("scope" in grant ? grant.scope : undefined) &&
      ("namespace" in candidate ? candidate.namespace : undefined) ===
        ("namespace" in grant ? grant.namespace : undefined) &&
      ("keyPrefix" in candidate ? candidate.keyPrefix : undefined) ===
        ("keyPrefix" in grant ? grant.keyPrefix : undefined),
  );
  if (existing === undefined) {
    return false;
  }
  const heldLabels = "labels" in existing ? existing.labels : undefined;
  if (heldLabels === undefined) {
    return true;
  }
  const asked = "labels" in grant ? grant.labels : undefined;
  return (
    asked !== undefined && asked.every((label) => heldLabels.includes(label))
  );
}

const notAskable = (index: number, issues: string): string =>
  invalidInputMessage(
    `\`grants[${String(index)}]\` is not a grant you may ask for: ${issues}`,
  );

function parseRequestedGrant(
  entry: GrantInput,
  index: number,
  context: RequestAccessContext,
): RequestedGrant | string {
  if (entry.resource === "repo") {
    const parsed = repoWriteGrantSchema.safeParse(entry);
    if (!parsed.success) {
      return notAskable(
        index,
        'the repo grant is `{ resource: "repo", action: "write", scope: "self" }`.',
      );
    }
    return context.repoWrite
      ? `You already hold this: ${REPO_WRITE_SENTENCE} Ask only for what you don't have.`
      : parsed.data;
  }
  if (entry.resource === "files") {
    return parseRequestedFilesGrant(entry, index, context);
  }
  if (entry.resource !== undefined && entry.resource !== "workItem") {
    return notAskable(
      index,
      '`resource` must be "workItem", "files" or "repo".',
    );
  }
  if (!requestableGrants(context).workItems) {
    return invalidInputMessage(
      "A chat may only ask for write on repo; its work item access comes from its chat config.",
    );
  }
  const parsed = grantSchema.safeParse({ ...entry, resource: "workItem" });
  if (!parsed.success) {
    return notAskable(
      index,
      parsed.error.issues.map((issue) => issue.message).join("; "),
    );
  }
  const grant = parsed.data;
  if (grant.action === "update" && grant.scope === "project") {
    return invalidInputMessage(
      "`update` on `project` is for code steps only; an agent may not ask for it.",
    );
  }
  if (isHeld(context.grants, grant)) {
    return `You already hold this: ${grantSentence(grant)} Ask only for what you don't have.`;
  }
  return grant;
}

/**
 * Validates the request, refuses grants the Task already holds or may not
 * ask for and requests with no turns left, then writes
 * `.scarn/grant-request.json` in the shape the yield's `grantRequest` takes.
 */
export async function requestAccess(
  directory: string,
  input: RequestAccessInput,
): Promise<string> {
  const worktree = await resolveWorktree(directory);
  const info = await loadCurrentExecutionInfo(worktree);
  if (info.turnsRemaining === 0) {
    return NO_TURNS_LEFT_MESSAGE;
  }
  if (!Array.isArray(input.grants) || input.grants.length === 0) {
    return invalidInputMessage("`grants` must name at least one grant.");
  }
  const grants: RequestedGrant[] = [];
  for (const [index, entry] of (
    input.grants as (GrantInput | null)[]
  ).entries()) {
    const grant = parseRequestedGrant(entry ?? {}, index, info);
    if (typeof grant === "string") {
      return grant;
    }
    grants.push(grant);
  }
  const request = grantRequestSchema.safeParse({
    reason: input.reason,
    grants,
  });
  if (!request.success) {
    return invalidInputMessage(
      typeof input.reason === "string" && input.reason.trim().length > 0
        ? request.error.issues.map((issue) => issue.message).join("; ")
        : "`reason` must say why you need these grants.",
    );
  }
  const body: GrantRequest = request.data;
  const filePath = buildGrantRequestPath(worktree);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(body, null, 2)}\n`, "utf8");
  return REQUEST_RECORDED_MESSAGE;
}

/** The `scarn-request-access` tool, bound to the plugin's directory. */
export function createScarnRequestAccessTool(
  directory: string,
  context: RequestAccessContext,
): ToolInfo {
  return {
    name: SCARN_REQUEST_ACCESS_TOOL,
    description: requestAccessDescription(context),
    input: {
      type: "object",
      properties: {
        reason: {
          type: "string",
          description: "Why you need these grants, in a sentence or two.",
        },
        grants: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: {
            type: "object",
            properties: {
              resource: {
                type: "string",
                enum: ["workItem", "files", "repo"],
              },
              action: {
                type: "string",
                enum: [
                  "read",
                  "update",
                  "comment",
                  "label",
                  "block",
                  "close",
                  "create",
                  "write",
                  "delete",
                ],
              },
              scope: { type: "string", enum: ["self", "children", "project"] },
              labels: { type: "array", items: { type: "string" } },
              keyPrefix: { type: "string" },
              path: {
                type: "string",
                description:
                  "For a files grant: the folder, such as /reports or /.",
              },
              overwrite: {
                type: "boolean",
                description:
                  "For a files write grant: also replace existing files.",
              },
            },
            required: ["action"],
          },
        },
      },
      required: ["reason", "grants"],
    },
    options: { codemode: false },
    execute: async (input) => ({
      content: await requestAccess(directory, input as RequestAccessInput),
    }),
  };
}
