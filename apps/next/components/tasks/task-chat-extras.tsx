"use client";

/**
 * A chat Task's sidebar extras: the repo and commit it reads, with a copy
 * button for the full commit, and End and Delete, each confirmed first and
 * shown by the chat's `capabilities`. Delete goes back to Runs.
 */

import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ConversationContract } from "@scarn/api/frontend-contracts";
import type { ConversationData } from "@/components/conversations/use-conversation";
import { notifyInboxChanged } from "@/components/inbox/inbox-api";
import { useRunsBackTarget } from "@/components/runs/runs-back-target";

/** What the Delete confirmation says, word for word. */
export const DELETE_CONFIRMATION_TEXT =
  "Deleted conversations can't be recovered.";

const SHORT_COMMIT_LENGTH = 12;

type Confirming = "end" | "delete" | null;

function repoName(repository: string): string {
  return repository
    .replace(/\.git$/u, "")
    .replace(/^[a-z]+:\/\/[^/]+\//iu, "")
    .replace(/^git@[^:]+:/u, "");
}

export function ChatContextLine({
  context,
}: {
  context: NonNullable<ConversationContract["context"]>;
}) {
  const [copied, setCopied] = useState(false);
  const { commit, branch } = context;
  return (
    <Stack
      direction="row"
      spacing={0.75}
      alignItems="center"
      flexWrap="wrap"
      useFlexGap
      data-testid="chat-context"
    >
      <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>
        {repoName(context.repository)}
      </Typography>
      {commit === null ? (
        <Typography variant="body2" sx={{ color: "text.disabled" }}>
          · Resolved when execution starts
        </Typography>
      ) : (
        <>
          {branch ? <Typography variant="body2">· {branch}</Typography> : null}
          <Typography variant="body2" sx={{ fontFamily: "monospace" }}>
            · {commit.slice(0, SHORT_COMMIT_LENGTH)}
          </Typography>
          <Tooltip title={copied ? "Copied" : "Copy full commit"}>
            <IconButton
              size="small"
              aria-label="Copy full commit"
              onClick={() => {
                void navigator.clipboard.writeText(commit).then(() => {
                  setCopied(true);
                });
              }}
            >
              <ContentCopyIcon sx={{ fontSize: 14 }} />
            </IconButton>
          </Tooltip>
        </>
      )}
    </Stack>
  );
}

/** End and Delete, each behind a confirmation dialog; `onDeleted` runs after a delete. */
export function ChatActions({
  data,
  conversation,
  onDeleted,
}: {
  data: ConversationData;
  conversation: ConversationContract;
  onDeleted: () => void;
}) {
  const [confirming, setConfirming] = useState<Confirming>(null);
  const [actionError, setActionError] = useState("");
  const capabilities = conversation.capabilities;
  const canEnd =
    Boolean(capabilities?.canEnd) && conversation.state !== "ended";
  const canDelete = Boolean(capabilities?.canDelete);
  const busy = data.pending !== null;

  const confirm = async () => {
    const action = confirming;
    if (action === null) return;
    setActionError("");
    const outcome = action === "end" ? await data.end() : await data.remove();
    setConfirming(null);
    if (!outcome.ok) {
      setActionError(outcome.error);
      return;
    }
    if (action === "delete") {
      notifyInboxChanged();
      onDeleted();
    }
  };

  if (!canEnd && !canDelete && !actionError) return null;

  return (
    <>
      <Stack direction="row" spacing={1} alignItems="center">
        {canEnd ? (
          <Button
            size="small"
            color="inherit"
            disabled={busy}
            onClick={() => {
              setConfirming("end");
            }}
          >
            End
          </Button>
        ) : null}
        {canDelete ? (
          <Button
            size="small"
            color="error"
            disabled={busy}
            onClick={() => {
              setConfirming("delete");
            }}
          >
            Delete
          </Button>
        ) : null}
      </Stack>
      {actionError ? <Alert severity="error">{actionError}</Alert> : null}
      <Dialog
        open={confirming !== null}
        onClose={() => {
          if (!busy) setConfirming(null);
        }}
      >
        <DialogTitle>
          {confirming === "delete"
            ? "Delete this conversation?"
            : "End this conversation?"}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirming === "delete"
              ? DELETE_CONFIRMATION_TEXT
              : "No one can reply after it ends. It stays readable."}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button
            disabled={busy}
            onClick={() => {
              setConfirming(null);
            }}
          >
            Cancel
          </Button>
          <Button
            color={confirming === "delete" ? "error" : "primary"}
            variant="contained"
            disabled={busy}
            onClick={() => {
              void confirm();
            }}
          >
            {confirming === "delete"
              ? "Delete conversation"
              : "End conversation"}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/** The sidebar's chat block; renders nothing for a Task that isn't a chat. */
export function TaskChatExtras({ data }: { data: ConversationData }) {
  const router = useRouter();
  const back = useRunsBackTarget();
  const { conversation } = data;
  if (!conversation?.state) return null;

  return (
    <Stack
      spacing={1}
      data-testid="task-chat-extras"
      sx={{ color: "text.secondary" }}
    >
      {conversation.context ? (
        <ChatContextLine context={conversation.context} />
      ) : null}
      <ChatActions
        data={data}
        conversation={conversation}
        onDeleted={() => {
          router.push(back.href);
        }}
      />
    </Stack>
  );
}
