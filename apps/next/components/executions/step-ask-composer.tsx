"use client";

/**
 * The inline composer "Ask a question about this" opens under a settled
 * step's chat. Sending starts an ordinary Chat (`createRepoConversation`)
 * whose first message carries the step's context above the question
 * (`askAboutTaskMessage`), then opens the new Chat's Task page.
 */

import {
  Alert,
  Box,
  Button,
  IconButton,
  InputBase,
  Stack,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { notifyInboxChanged } from "@/components/inbox/inbox-api";
import {
  useProjectPath,
  useProjectRoute,
} from "@/components/project-route-context";
import { createRepoConversation } from "@/components/repo-conversations/repo-conversation-api";
import { newTaskError } from "@/components/new-task/new-task-error";
import {
  askAboutTaskMessage,
  askQuestionMaxLength,
  type AskAboutTaskContext,
} from "./ask-about-task-message";

export function StepAskComposer({
  context,
  onCancel,
}: {
  context: AskAboutTaskContext;
  onCancel: () => void;
}) {
  const router = useRouter();
  const { projectId } = useProjectRoute();
  const projectPath = useProjectPath();
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trimmed = question.trim();

  const send = async () => {
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    try {
      const conversation = await createRepoConversation(
        projectId,
        askAboutTaskMessage({ ...context, question: trimmed }),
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
    <Box
      data-testid="step-ask-composer"
      sx={{
        mt: 1,
        mb: 2,
        p: 1.5,
        borderRadius: 2,
        border: 1,
        borderColor: (theme) => alpha(theme.palette.primary.main, 0.5),
        backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.06),
      }}
    >
      <Typography
        variant="caption"
        sx={{ color: "primary.main", fontWeight: 600 }}
      >
        Ask a question about {context.stepName}
      </Typography>
      <Stack direction="row" alignItems="flex-end" spacing={1}>
        <InputBase
          autoFocus
          multiline
          fullWidth
          placeholder="Starts a new task that can read this step…"
          value={question}
          disabled={sending}
          inputProps={{
            maxLength: askQuestionMaxLength(context),
            "aria-label": "Your question about this step",
          }}
          onChange={(event) => {
            setQuestion(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") onCancel();
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void send();
            }
          }}
          sx={{ fontSize: 15, mt: 0.5 }}
        />
        <Button size="small" color="inherit" onClick={onCancel}>
          Cancel
        </Button>
        <IconButton
          aria-label="Ask"
          disabled={!trimmed || sending}
          onClick={() => {
            void send();
          }}
          sx={{
            width: 34,
            height: 34,
            backgroundColor: "primary.main",
            color: "primary.contrastText",
            "&:hover": {
              backgroundColor: (theme) =>
                alpha(theme.palette.primary.main, 0.85),
            },
            "&.Mui-disabled": {
              backgroundColor: (theme) =>
                alpha(theme.palette.text.primary, 0.08),
            },
          }}
        >
          <ArrowUpwardIcon sx={{ fontSize: 18 }} />
        </IconButton>
      </Stack>
      {error ? (
        <Alert severity="error" sx={{ mt: 1 }}>
          {error}
        </Alert>
      ) : null}
    </Box>
  );
}
