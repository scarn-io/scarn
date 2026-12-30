/**
 * The project "Chat defaults" form's state, read from the effective chat
 * config and written back as the `PATCH /projects/:id/chat-defaults` layer.
 */
import type {
  ProjectChatDefaults,
  UpdateProjectChatDefaultsBody,
} from "@scarn/core/conversations/chat-config/contracts/chat-defaults-contracts";
import type { Grant } from "@scarn/core/tasks/task/contracts/grants";

type ChatConfig = ProjectChatDefaults["effective"];
type ChatDefaultsLayer = NonNullable<
  UpdateProjectChatDefaultsBody["chatDefaults"]
>;

export type ChatDefaultsForm = {
  useBuiltInPrompt: boolean;
  instructions: string;
  /** `""` is the repo's default environment. */
  environment: string;
  /** `""` is the repo's default branch. */
  baseBranch: string;
  agentCanPush: boolean;
  limitOn: boolean;
  max: string;
  waiting: string;
  /** `""` is no named group. */
  group: string;
  /** `""` is no timeout. */
  timeoutSeconds: string;
  workItemsRead: boolean;
  workItemsCreate: boolean;
  /** Comma-separated labels a created work item gets. */
  createLabels: string;
  /** Work item grants set through the API that this form doesn't edit; kept as they are. */
  otherGrants: Grant[];
};

export const AGENT_CAN_PUSH_WARNING =
  "Agents in chats can push branches to this repo using the worker's git credentials. Protect your base branch.";

const isProjectRead = (grant: Grant) =>
  grant.resource === "workItem" &&
  grant.action === "read" &&
  grant.scope === "project";

const isProjectCreate = (
  grant: Grant,
): grant is Extract<
  Grant,
  { resource: "workItem"; action: "create"; scope: "project" }
> =>
  grant.resource === "workItem" &&
  grant.action === "create" &&
  grant.scope === "project" &&
  grant.keyPrefix === undefined;

export const toChatDefaultsForm = (config: ChatConfig): ChatDefaultsForm => {
  const grants = config.features.workItems;
  const create = grants.find(isProjectCreate);
  const limit = config.concurrency?.limit ?? null;
  return {
    useBuiltInPrompt: config.instructions === null,
    instructions: config.instructions ?? "",
    environment: config.environment?.name ?? "",
    baseBranch: config.git.baseBranch ?? "",
    agentCanPush: config.git.gitCredentials === "auto",
    limitOn: limit !== null,
    max: limit ? String(limit.max) : "1",
    waiting: limit ? String(limit.waiting) : "0",
    group: config.concurrency?.group ?? "",
    timeoutSeconds:
      config.timeoutSeconds === null ? "" : String(config.timeoutSeconds),
    workItemsRead: grants.some(isProjectRead),
    workItemsCreate: create !== undefined,
    createLabels: create ? create.labels.join(", ") : "",
    otherGrants: grants.filter(
      (grant) => !isProjectRead(grant) && !isProjectCreate(grant),
    ),
  };
};

const parseLabels = (text: string): string[] => [
  ...new Set(
    text
      .split(",")
      .map((label) => label.trim())
      .filter((label) => label !== ""),
  ),
];

/** Whole numbers only; anything else is sent as-is for the API to refuse. */
const toNumber = (text: string): number => Number(text.trim());

/** A problem the API would refuse, in words, or null when the form can be saved. */
export const chatDefaultsFormError = (
  form: ChatDefaultsForm,
): string | null => {
  if (form.limitOn) {
    const max = toNumber(form.max);
    const waiting = toNumber(form.waiting);
    if (!Number.isInteger(max) || max < 1) {
      return "Max running must be a whole number of at least 1.";
    }
    if (!Number.isInteger(waiting) || waiting < 0) {
      return "Max waiting must be a whole number of 0 or more.";
    }
  }
  if (form.timeoutSeconds.trim() !== "") {
    const timeout = toNumber(form.timeoutSeconds);
    if (!Number.isInteger(timeout) || timeout < 1) {
      return "Timeout must be a whole number of seconds, at least 1.";
    }
  }
  if (form.workItemsCreate && parseLabels(form.createLabels).length === 0) {
    return "Name at least one label for work items chats create.";
  }
  return null;
};

/** The layer the form saves: every field set, so the defaults read exactly as shown. */
export const toChatDefaultsLayer = (
  form: ChatDefaultsForm,
): ChatDefaultsLayer => {
  const instructions = form.instructions.trim();
  const limit = form.limitOn
    ? { max: toNumber(form.max), waiting: toNumber(form.waiting) }
    : null;
  const group = form.group === "" ? null : form.group;
  const workItems: Grant[] = [
    ...(form.workItemsRead
      ? [{ resource: "workItem", action: "read", scope: "project" } as const]
      : []),
    ...(form.workItemsCreate
      ? [
          {
            resource: "workItem",
            action: "create",
            scope: "project",
            labels: parseLabels(form.createLabels),
          } as const,
        ]
      : []),
    ...form.otherGrants,
  ];
  return {
    instructions:
      form.useBuiltInPrompt || instructions === "" ? null : instructions,
    environment: form.environment === "" ? null : { name: form.environment },
    git: {
      baseBranch: form.baseBranch.trim() === "" ? null : form.baseBranch.trim(),
      gitCredentials: form.agentCanPush ? "auto" : "none",
    },
    concurrency: limit === null && group === null ? null : { limit, group },
    timeoutSeconds:
      form.timeoutSeconds.trim() === "" ? null : toNumber(form.timeoutSeconds),
    features: { workItems },
  };
};
