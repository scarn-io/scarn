"use client";

/**
 * The New task composer's "Chat options": base branch and "Agent can push"
 * for this one chat (decision 11 of `docs/plans/explicit-chats.md`). The
 * environment is the composer's own picker. Untouched fields inherit the
 * project's chat defaults, so only what the person changed is sent.
 */
import { useEffect, useState } from "react";
import { Button, Collapse, Stack, TextField } from "@mui/material";
import TuneIcon from "@mui/icons-material/Tune";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import type { RepoConversationOverrides } from "@/components/repo-conversations/repo-conversation-api";
import { AgentCanPushField } from "@/components/settings/chat-config-fields";

export type NewChatOptions = {
  /** `""` inherits. */
  baseBranch: string;
  /** `null` until changed, so the default is inherited. */
  agentCanPush: boolean | null;
};

export const NO_CHAT_OPTIONS: NewChatOptions = {
  baseBranch: "",
  agentCanPush: null,
};

/**
 * The overrides a new chat sends: the picked environment, when there is
 * one, and the git options that were changed. Undefined when nothing was.
 */
export const toChatOverrides = (
  environment: string | null,
  options: NewChatOptions,
  defaultCanPush: boolean,
): RepoConversationOverrides | undefined => {
  const overrides: RepoConversationOverrides = {};
  if (environment !== null) overrides.environment = { name: environment };
  const baseBranch = options.baseBranch.trim();
  const git: NonNullable<RepoConversationOverrides["git"]> = {};
  if (baseBranch !== "") git.baseBranch = baseBranch;
  if (
    options.agentCanPush !== null &&
    options.agentCanPush !== defaultCanPush
  ) {
    git.gitCredentials = options.agentCanPush ? "auto" : "none";
  }
  if (Object.keys(git).length > 0) overrides.git = git;
  return Object.keys(overrides).length > 0 ? overrides : undefined;
};

/** Whether the project's chat defaults let agents push; false when they can't be read. */
export function useDefaultAgentCanPush(projectId: string): boolean {
  const [canPush, setCanPush] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void getBrowserScarnApiClient()
      .api.projects({ projectId })
      ["chat-defaults"].get()
      .then(({ data }) => {
        if (!cancelled && data) {
          setCanPush(data.effective.git.gitCredentials === "auto");
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId]);
  return canPush;
}

/** The "Chat options" toggle; the options themselves show below the composer row when open. */
export function ChatOptionsToggle({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <Button
      size="small"
      color="inherit"
      startIcon={<TuneIcon sx={{ fontSize: 14 }} />}
      aria-expanded={open}
      onClick={onToggle}
      sx={{ fontSize: 12.5, color: "text.secondary", minWidth: 0, px: 0.75 }}
    >
      Chat options
    </Button>
  );
}

export function NewChatOptionsFields({
  open,
  options,
  defaultCanPush,
  disabled,
  onChange,
}: {
  open: boolean;
  options: NewChatOptions;
  defaultCanPush: boolean;
  disabled: boolean;
  onChange: (options: NewChatOptions) => void;
}) {
  return (
    <Collapse in={open} unmountOnExit>
      <Stack spacing={1.5} sx={{ pt: 1.5, px: 0.5 }}>
        <TextField
          size="small"
          label="Base branch"
          value={options.baseBranch}
          disabled={disabled}
          placeholder="Project chat default"
          slotProps={{ inputLabel: { shrink: true } }}
          onChange={(event) => {
            onChange({ ...options, baseBranch: event.target.value });
          }}
          sx={{ maxWidth: 320 }}
        />
        <AgentCanPushField
          checked={options.agentCanPush ?? defaultCanPush}
          disabled={disabled}
          onChange={(agentCanPush) => {
            onChange({ ...options, agentCanPush });
          }}
        />
      </Stack>
    </Collapse>
  );
}
