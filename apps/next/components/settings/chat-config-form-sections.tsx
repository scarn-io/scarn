"use client";

/**
 * The chat config form's sections — prompt, environment, git, concurrency,
 * timeout and work item tools — shared by project "Chat defaults" and a Slack
 * integration's settings. A section given `inherit` gets a "Use project
 * default" switch; while it's on, the section shows the project's value
 * read-only.
 */
import type { ReactNode } from "react";
import {
  Checkbox,
  Divider,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import type { ProjectEnvironment } from "@/components/tasks/use-project-environments";
import { AgentCanPushField, ChatEnvironmentField } from "./chat-config-fields";
import type { ChatDefaultsForm } from "./project-chat-defaults-form";
import type { ChatConcurrencyGroup } from "./use-chat-concurrency-groups";

export type ChatConfigField =
  | "instructions"
  | "environment"
  | "git"
  | "concurrency"
  | "timeoutSeconds"
  | "features";

export type ChatConfigFieldInherit = {
  /** True while the field uses the project's value. */
  inherited: boolean;
  onChange: (inherited: boolean) => void;
};

function Section({
  title,
  inherit,
  disabled,
  children,
}: {
  title: string;
  inherit?: ChatConfigFieldInherit;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <Stack spacing={1.5}>
      <Stack
        direction="row"
        spacing={1}
        alignItems="center"
        justifyContent="space-between"
      >
        <Typography variant="subtitle2">{title}</Typography>
        {inherit ? (
          <FormControlLabel
            sx={{ mr: 0 }}
            control={
              <Switch
                size="small"
                checked={inherit.inherited}
                disabled={disabled}
                slotProps={{
                  input: { "aria-label": `${title}: use project default` },
                }}
                onChange={(event) => {
                  inherit.onChange(event.target.checked);
                }}
              />
            }
            label={
              <Typography variant="body2" color="text.secondary">
                Use project default
              </Typography>
            }
          />
        ) : null}
      </Stack>
      {children}
    </Stack>
  );
}

export function ChatConfigFormSections({
  form,
  update,
  disabled,
  environments,
  groups,
  inheritFor,
  agentCanPushWarning,
}: {
  form: ChatDefaultsForm;
  update: (patch: Partial<ChatDefaultsForm>) => void;
  disabled: boolean;
  environments: readonly ProjectEnvironment[];
  groups: readonly ChatConcurrencyGroup[];
  /** Gives each field a "Use project default" switch; omitted, every field is its own value. */
  inheritFor?: (field: ChatConfigField) => ChatConfigFieldInherit;
  agentCanPushWarning?: string;
}) {
  const groupKeys = groups.map((group) => group.key);
  const groupOptions =
    form.group !== "" && !groupKeys.includes(form.group)
      ? [form.group, ...groupKeys]
      : groupKeys;
  const inherit = (field: ChatConfigField) => inheritFor?.(field);
  const off = (field: ChatConfigField) =>
    disabled || inherit(field)?.inherited === true;

  return (
    <Stack spacing={2.5} divider={<Divider flexItem />}>
      <Section
        title="Prompt"
        inherit={inherit("instructions")}
        disabled={disabled}
      >
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={form.useBuiltInPrompt}
              disabled={off("instructions")}
              onChange={(event) => {
                update({ useBuiltInPrompt: event.target.checked });
              }}
            />
          }
          label="Use Scarn's built-in prompt"
        />
        {form.useBuiltInPrompt ? null : (
          <TextField
            label="Instructions"
            multiline
            minRows={4}
            value={form.instructions}
            disabled={off("instructions")}
            helperText="Replaces Scarn's built-in prompt. Scarn still tells the agent about the conversation, its tools and how to answer."
            onChange={(event) => {
              update({ instructions: event.target.value });
            }}
          />
        )}
      </Section>
      <Section
        title="Environment"
        inherit={inherit("environment")}
        disabled={disabled}
      >
        <ChatEnvironmentField
          environments={environments}
          value={form.environment}
          defaultLabel="Repo default"
          disabled={off("environment")}
          helperText="Runs chats in a named environment instead of the repo's default."
          onChange={(environment) => {
            update({ environment });
          }}
        />
      </Section>
      <Section title="Git" inherit={inherit("git")} disabled={disabled}>
        <TextField
          label="Base branch"
          value={form.baseBranch}
          disabled={off("git")}
          placeholder="Repo default branch"
          helperText="The branch chats check out. May use {{env.NAME}} from the environment."
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={(event) => {
            update({ baseBranch: event.target.value });
          }}
        />
        <AgentCanPushField
          checked={form.agentCanPush}
          disabled={off("git")}
          warning={agentCanPushWarning}
          onChange={(agentCanPush) => {
            update({ agentCanPush });
          }}
        />
      </Section>
      <Section
        title="Concurrency"
        inherit={inherit("concurrency")}
        disabled={disabled}
      >
        <FormControlLabel
          control={
            <Switch
              size="small"
              checked={form.limitOn}
              disabled={off("concurrency")}
              onChange={(event) => {
                update({ limitOn: event.target.checked });
              }}
            />
          }
          label="Limit how many chats run at once"
        />
        {form.limitOn ? (
          <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
            <TextField
              label="Max running"
              type="number"
              size="small"
              value={form.max}
              disabled={off("concurrency")}
              onChange={(event) => {
                update({ max: event.target.value });
              }}
            />
            <TextField
              label="Max waiting"
              type="number"
              size="small"
              value={form.waiting}
              disabled={off("concurrency")}
              onChange={(event) => {
                update({ waiting: event.target.value });
              }}
            />
          </Stack>
        ) : null}
        <TextField
          select
          label="Concurrency group"
          value={form.group}
          disabled={off("concurrency")}
          helperText="Chats also share a named project group's slots."
          slotProps={{
            select: { displayEmpty: true },
            inputLabel: { shrink: true },
          }}
          onChange={(event) => {
            update({ group: event.target.value });
          }}
        >
          <MenuItem value="">None</MenuItem>
          {groupOptions.map((key) => (
            <MenuItem key={key} value={key}>
              {key}
            </MenuItem>
          ))}
        </TextField>
      </Section>
      <Section
        title="Timeout"
        inherit={inherit("timeoutSeconds")}
        disabled={disabled}
      >
        <TextField
          label="Timeout (seconds)"
          type="number"
          value={form.timeoutSeconds}
          disabled={off("timeoutSeconds")}
          placeholder="No timeout"
          helperText="Each chat turn stops after this long."
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={(event) => {
            update({ timeoutSeconds: event.target.value });
          }}
        />
      </Section>
      <Section
        title="Work item tools"
        inherit={inherit("features")}
        disabled={disabled}
      >
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={form.workItemsRead}
              disabled={off("features")}
              onChange={(event) => {
                update({ workItemsRead: event.target.checked });
              }}
            />
          }
          label="Read the project's work items"
        />
        <FormControlLabel
          control={
            <Checkbox
              size="small"
              checked={form.workItemsCreate}
              disabled={off("features")}
              onChange={(event) => {
                update({ workItemsCreate: event.target.checked });
              }}
            />
          }
          label="Create work items"
        />
        {form.workItemsCreate ? (
          <TextField
            label="Labels"
            size="small"
            value={form.createLabels}
            disabled={off("features")}
            helperText="Comma-separated labels the chat may set on work items it creates."
            onChange={(event) => {
              update({ createLabels: event.target.value });
            }}
          />
        ) : null}
      </Section>
    </Stack>
  );
}
