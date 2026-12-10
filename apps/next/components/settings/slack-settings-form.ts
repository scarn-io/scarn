/**
 * A Slack integration's settings form (decision 16 of
 * `docs/plans/slack-integration.md`): the chat config form, where each field
 * is "Use project default" or the integration's own value. A field that uses
 * the project default shows the project's value and is left out of the
 * saved layer.
 */
import type { ProjectChatDefaults } from "@scarn/core/conversations/chat-config/contracts/chat-defaults-contracts";
import type { SlackProjectIntegrationContract } from "@scarn/core/integrations/project-integration/contracts/project-integration-contracts";
import type { ChatConfigField } from "./chat-config-form-sections";
import {
  toChatDefaultsForm,
  toChatDefaultsLayer,
  type ChatDefaultsForm,
} from "./project-chat-defaults-form";

type ChatConfig = ProjectChatDefaults["effective"];
export type SlackSettingsLayer = SlackProjectIntegrationContract["settings"];

export const SLACK_GIT_PUSH_WARNING =
  "Anyone in the mapped channels can ask the agent to push branches to this repo. Protect your base branch.";

export const CHAT_CONFIG_FIELDS: readonly ChatConfigField[] = [
  "instructions",
  "environment",
  "git",
  "concurrency",
  "timeoutSeconds",
  "features",
];

/** Which form keys each chat config field owns. */
const FORM_KEYS: Record<ChatConfigField, readonly (keyof ChatDefaultsForm)[]> =
  {
    instructions: ["useBuiltInPrompt", "instructions"],
    environment: ["environment"],
    git: ["baseBranch", "agentCanPush"],
    concurrency: ["limitOn", "max", "waiting", "group"],
    timeoutSeconds: ["timeoutSeconds"],
    features: [
      "workItemsRead",
      "workItemsCreate",
      "createLabels",
      "otherGrants",
    ],
  };

/** The project's chat config when its chat defaults couldn't be read: Scarn's built-in defaults. */
export const BUILT_IN_PROJECT_CHAT_CONFIG: ChatConfig = {
  instructions: null,
  environment: null,
  git: { baseBranch: null, gitCredentials: "none" },
  concurrency: null,
  timeoutSeconds: null,
  features: { workItems: [] },
};

export type SlackSettingsForm = {
  form: ChatDefaultsForm;
  /** True where the integration has its own value. */
  own: Record<ChatConfigField, boolean>;
};

const ownFields = (
  settings: SlackSettingsLayer,
): Record<ChatConfigField, boolean> => ({
  instructions: settings.instructions !== undefined,
  environment: settings.environment !== undefined,
  git:
    settings.git?.baseBranch !== undefined ||
    settings.git?.gitCredentials !== undefined,
  concurrency: settings.concurrency !== undefined,
  timeoutSeconds: settings.timeoutSeconds !== undefined,
  features: settings.features !== undefined,
});

export const toSlackSettingsForm = (
  settings: SlackSettingsLayer,
  project: ChatConfig,
): SlackSettingsForm => {
  const own = ownFields(settings);
  const shown: ChatConfig = {
    instructions: own.instructions
      ? (settings.instructions ?? null)
      : project.instructions,
    environment: own.environment
      ? (settings.environment ?? null)
      : project.environment,
    git: own.git
      ? {
          baseBranch:
            settings.git?.baseBranch === undefined
              ? project.git.baseBranch
              : settings.git.baseBranch,
          gitCredentials:
            settings.git?.gitCredentials ?? project.git.gitCredentials,
        }
      : project.git,
    concurrency: own.concurrency
      ? (settings.concurrency ?? null)
      : project.concurrency,
    timeoutSeconds: own.timeoutSeconds
      ? (settings.timeoutSeconds ?? null)
      : project.timeoutSeconds,
    features: settings.features ?? project.features,
  };
  return { form: toChatDefaultsForm(shown), own };
};

/** Switches a field between "Use project default" (showing the project's value) and its own value, starting from what's shown. */
export const setFieldInherited = (
  current: SlackSettingsForm,
  field: ChatConfigField,
  inherited: boolean,
  project: ChatConfig,
): SlackSettingsForm => {
  const own = { ...current.own, [field]: !inherited };
  if (!inherited) return { form: current.form, own };
  const projectForm = toChatDefaultsForm(project);
  const form: ChatDefaultsForm = { ...current.form };
  for (const key of FORM_KEYS[field]) {
    Object.assign(form, { [key]: projectForm[key] });
  }
  return { form, own };
};

/** The settings layer to save: only the fields with their own value. */
export const toSlackSettingsLayer = ({
  form,
  own,
}: SlackSettingsForm): SlackSettingsLayer => {
  const full = toChatDefaultsLayer(form);
  return {
    ...(own.instructions ? { instructions: full.instructions } : {}),
    ...(own.environment ? { environment: full.environment } : {}),
    ...(own.git ? { git: full.git } : {}),
    ...(own.concurrency ? { concurrency: full.concurrency } : {}),
    ...(own.timeoutSeconds ? { timeoutSeconds: full.timeoutSeconds } : {}),
    ...(own.features ? { features: full.features } : {}),
  };
};
