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
import { useOwnDraft, type ComposerDraft } from "./step-drafts";
import type { VisitActionOutcome } from "./use-execution-detail";

export function StepAskComposer({
  context,
  onCancel,
  autoFocus = true,
  draft,
}: {
  context: AskAboutTaskContext;
  onCancel: () => void;
  /** Off when it reappears with a draft nobody just opened. */
  autoFocus?: boolean;
  /** The question and its send, for hosts that keep them after unmounting. */
  draft?: ComposerDraft;
}) {
  const router = useRouter();
  const { projectId } = useProjectRoute();
  const projectPath = useProjectPath();
  const ownDraft = useOwnDraft("ask");
  const { setBody: setQuestion, send: sendDraft, ...ask } = draft ?? ownDraft;
  const { body: question, sending, error } = ask.draft;
  const trimmed = question.trim();

  const createChat = async (): Promise<VisitActionOutcome> => {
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
      return { ok: true };
    } catch (sendError) {
      return { ok: false, error: newTaskError(sendError) };
    }
  };
  const send = () => {
    if (trimmed) void sendDraft(createChat);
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
          autoFocus={autoFocus}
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
            if (event.key === "Escape" && !sending) onCancel();
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              send();
            }
          }}
          sx={{ fontSize: 15, mt: 0.5 }}
        />
        <Button
          size="small"
          color="inherit"
          disabled={sending}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <IconButton
          aria-label="Ask"
          disabled={!trimmed || sending}
          onClick={send}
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
