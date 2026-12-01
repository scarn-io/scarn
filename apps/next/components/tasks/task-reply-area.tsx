"use client";

/**
 * The bottom of a Task's transcript: where a reply goes (`ReplyTarget`). A
 * pipeline step's Task links to its step; a chat gets the reply box or why
 * it's closed, under a failed turn's reason and Retry; a work-item Task's
 * conversation gets the reply box only while it takes replies, the
 * transcript's status line saying why otherwise. A conversation the viewer
 * can no longer read (deleted, or access lost) says so instead.
 */

import { Alert, Button, Stack } from "@mui/material";
import Link from "next/link";
import { ConversationMessageBox } from "@/components/conversations/conversation-panel";
import type { ConversationData } from "@/components/conversations/use-conversation";
import { ChatFailure } from "./task-chat-failure";
import type { ReplyTarget } from "./use-task-page";

export function TaskReplyArea({
  reply,
  conversation,
}: {
  reply: ReplyTarget;
  conversation: ConversationData;
}) {
  switch (reply.kind) {
    case "none":
      return conversation.unavailable ? (
        <Alert
          severity="info"
          variant="outlined"
          data-testid="chat-unavailable"
        >
          {conversation.error}
        </Alert>
      ) : null;
    case "step":
      return (
        <Alert
          severity="info"
          variant="outlined"
          action={
            <Button
              component={Link}
              href={reply.href}
              size="small"
              color="inherit"
            >
              Open step
            </Button>
          }
        >
          This Task is a pipeline step. Reply or retry with steering from the
          step, so the rest of the run re-runs with it.
        </Alert>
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
          <ConversationMessageBox data={conversation} mode="chat" />
        </Stack>
      );
    case "conversation":
      return reply.acceptsReplies ? (
        <ConversationMessageBox data={conversation} />
      ) : null;
  }
}
