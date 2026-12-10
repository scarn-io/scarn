"use client";

/**
 * The bottom of a Task's transcript: a step Task's "Retry with steering" and
 * "Ask a question about this" pills, then the composer (`ReplyTarget`). The
 * composer shows whatever the conversation's state, pipeline step Tasks
 * included (decision 15); a chat's failed turn shows its reason and Retry
 * above it. A 409 (a full concurrency group) shows above the composer and
 * keeps the text. A conversation the viewer can no longer read (deleted, or
 * access lost) says so instead.
 */

import { Alert, Stack } from "@mui/material";
import { ConversationMessageBox } from "@/components/conversations/conversation-panel";
import { ChatFailure } from "./task-chat-failure";
import { TaskStepActions } from "./task-step-actions";
import type { TaskPageData } from "./use-task-page";

export function TaskReplyArea({ data }: { data: TaskPageData }) {
  const { reply, conversation, controls, task } = data;
  const pills =
    controls.steer || controls.ask ? <TaskStepActions data={data} /> : null;
  const workItemLabel = task.workItem?.platformKey ?? null;

  switch (reply.kind) {
    case "none":
      return (
        <>
          {pills}
          {conversation.unavailable ? (
            <Alert
              severity="info"
              variant="outlined"
              data-testid="chat-unavailable"
            >
              {conversation.error}
            </Alert>
          ) : null}
        </>
      );
    case "chat":
      return (
        <Stack spacing={1.5}>
          {conversation.conversation?.state === "failed" ? (
            <ChatFailure
              data={conversation}
              conversation={conversation.conversation}
            />
          ) : null}
          <ConversationMessageBox
            data={conversation}
            mode="chat"
            alwaysOpen
            workItemLabel={workItemLabel}
          />
        </Stack>
      );
    case "conversation":
      return (
        <>
          {pills}
          <ConversationMessageBox
            data={conversation}
            alwaysOpen
            workItemLabel={workItemLabel}
          />
        </>
      );
  }
}
