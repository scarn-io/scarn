"use client";

/**
 * The New task composer: a prompt box with an environment picker and chat
 * options below it. Enter sends, Shift+Enter adds a line, Escape leaves the
 * box. Sending starts a chat (`POST /projects/:pid/conversations`) in the
 * chosen environment, or the project's chat default, with any changed chat
 * options as overrides, and opens its Task page.
 */

import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import KeyboardArrowDownIcon from "@mui/icons-material/KeyboardArrowDown";
import LayersOutlinedIcon from "@mui/icons-material/LayersOutlined";
import {
  Alert,
  Box,
  ButtonBase,
  IconButton,
  InputBase,
  ListItemText,
  Menu,
  MenuItem,
  Stack,
} from "@mui/material";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CONVERSATION_MESSAGE_BODY_MAX_LENGTH } from "@scarn/api/frontend-contracts";
import { notifyInboxChanged } from "@/components/inbox/inbox-api";
import {
  MachinePresenceLine,
  machinePresenceHint,
} from "@/components/machines/machine-presence-hint";
import { useProjectPresence } from "@/components/machines/use-project-presence";
import { useProjectPath } from "@/components/project-route-context";
import { createRepoConversation } from "@/components/repo-conversations/repo-conversation-api";
import {
  useProjectEnvironments,
  type ProjectEnvironment,
} from "@/components/tasks/use-project-environments";
import {
  ChatOptionsToggle,
  NO_CHAT_OPTIONS,
  NewChatOptionsFields,
  toChatOverrides,
  useDefaultAgentCanPush,
} from "./new-chat-options";
import { newTaskError } from "./new-task-error";
import { useRememberedEnvironment } from "./use-remembered-environment";

const REPO_DEFAULT = "Repo default";

function EnvironmentPicker({
  environments,
  value,
  disabled,
  onChange,
}: {
  environments: ProjectEnvironment[];
  value: string | null;
  disabled: boolean;
  onChange: (name: string | null) => void;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => {
    setAnchor(null);
  };
  const choose = (name: string | null) => {
    onChange(name);
    close();
  };
  return (
    <>
      <ButtonBase
        aria-label={`Environment: ${value ?? REPO_DEFAULT}`}
        aria-haspopup="menu"
        disabled={disabled}
        onClick={(event) => {
          setAnchor(event.currentTarget);
        }}
        sx={{
          gap: 0.5,
          px: 0.75,
          py: 0.25,
          borderRadius: 1,
          fontSize: 12.5,
          color: "text.secondary",
          "&:hover": {
            bgcolor: "var(--color-bg-hover)",
            color: "text.primary",
          },
        }}
      >
        <LayersOutlinedIcon sx={{ fontSize: 14 }} />
        {value ?? REPO_DEFAULT}
        <KeyboardArrowDownIcon sx={{ fontSize: 14 }} />
      </ButtonBase>
      <Menu anchorEl={anchor} open={Boolean(anchor)} onClose={close}>
        <MenuItem
          selected={value === null}
          onClick={() => {
            choose(null);
          }}
          sx={{ fontSize: 13 }}
        >
          {REPO_DEFAULT}
        </MenuItem>
        {environments.map((environment) => (
          <MenuItem
            key={environment.name}
            selected={environment.name === value}
            onClick={() => {
              choose(environment.name);
            }}
          >
            <ListItemText
              primary={environment.name}
              secondary={environment.description}
              slotProps={{
                primary: { sx: { fontSize: 13 } },
                secondary: { sx: { fontSize: 12 } },
              }}
            />
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

export function NewTaskComposer({
  projectId,
  autoFocus = false,
}: {
  projectId: string;
  autoFocus?: boolean;
}) {
  const router = useRouter();
  const projectPath = useProjectPath();
  const environments = useProjectEnvironments(projectId);
  const [environment, setEnvironment] = useRememberedEnvironment(
    projectId,
    environments,
  );
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [options, setOptions] = useState(NO_CHAT_OPTIONS);
  const defaultCanPush = useDefaultAgentCanPush(projectId);
  const presenceHint = machinePresenceHint(useProjectPresence(projectId));
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = body.trim();

  const send = async () => {
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    try {
      const conversation = await createRepoConversation(
        projectId,
        trimmed,
        toChatOverrides(environment, options, defaultCanPush),
      );
      notifyInboxChanged();
      router.push(
        conversation.taskId
          ? projectPath("runs", "tasks", conversation.taskId)
          : projectPath("conversations", conversation.id),
      );
    } catch (sendError) {
      setError(newTaskError(sendError));
      setSending(false);
    }
  };

  return (
    <Box data-testid="new-task-composer" sx={{ width: "100%" }}>
      <Box
        sx={{
          borderRadius: 2,
          border: 1,
          borderColor: "divider",
          bgcolor: "var(--color-surface)",
          px: 1.5,
          pt: 1.5,
          pb: 1,
          "&:focus-within": { borderColor: "var(--color-border-strong)" },
        }}
      >
        <InputBase
          autoFocus={autoFocus}
          multiline
          fullWidth
          minRows={2}
          maxRows={10}
          placeholder="Describe a bug, a task, or ask a question…"
          value={body}
          disabled={sending}
          inputProps={{
            maxLength: CONVERSATION_MESSAGE_BODY_MAX_LENGTH,
            "aria-label": "Describe the task",
          }}
          onChange={(event) => {
            setBody(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              (event.target as HTMLElement).blur();
            }
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          sx={{ fontSize: 15 }}
        />
        <Stack direction="row" justifyContent="flex-end" sx={{ mt: 0.75 }}>
          <IconButton
            aria-label="Start task"
            disabled={!trimmed || sending}
            onClick={() => {
              void send();
            }}
            sx={{
              width: 30,
              height: 30,
              borderRadius: 1.5,
              bgcolor: "primary.main",
              color: "primary.contrastText",
              "&:hover": { bgcolor: "primary.dark" },
              "&.Mui-disabled": { bgcolor: "var(--color-bg-hover)" },
            }}
          >
            <ArrowUpwardIcon sx={{ fontSize: 16 }} />
          </IconButton>
        </Stack>
      </Box>
      <Stack direction="row" alignItems="center" sx={{ mt: 0.75, px: 0.5 }}>
        <EnvironmentPicker
          environments={environments}
          value={environment}
          disabled={sending}
          onChange={setEnvironment}
        />
        <ChatOptionsToggle
          open={optionsOpen}
          onToggle={() => {
            setOptionsOpen((open) => !open);
          }}
        />
      </Stack>
      <NewChatOptionsFields
        open={optionsOpen}
        options={options}
        defaultCanPush={defaultCanPush}
        disabled={sending}
        onChange={setOptions}
      />
      {presenceHint ? (
        <Box sx={{ mt: 1, px: 0.5 }}>
          <MachinePresenceLine hint={presenceHint} />
        </Box>
      ) : null}
      {error ? (
        <Alert severity="error" sx={{ mt: 1.5 }}>
          {error}
        </Alert>
      ) : null}
    </Box>
  );
}
