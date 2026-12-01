"use client";

import { Alert, Button, Typography } from "@mui/material";
import { useState } from "react";
import type { ConversationContract } from "@scarn/api/frontend-contracts";
import type { ConversationData } from "@/components/conversations/use-conversation";

/**
 * A chat's failed turn: why it failed and, by `capabilities.canRetry`, a
 * Retry that posts the latest run's id. A stale retry (409) reads the chat
 * again.
 */
export function ChatFailure({
  data,
  conversation,
}: {
  data: ConversationData;
  conversation: ConversationContract;
}) {
  const [error, setError] = useState("");
  const canRetry = Boolean(conversation.capabilities?.canRetry);

  const retry = async () => {
    setError("");
    const outcome = await data.retryTurn(conversation.latestRun?.id ?? null);
    if (outcome.ok) return;
    setError(outcome.error);
    if (outcome.status === 409) data.refetch();
  };

  return (
    <Alert
      severity="error"
      data-testid="chat-failure"
      action={
        canRetry ? (
          <Button
            color="inherit"
            size="small"
            disabled={data.pending !== null}
            onClick={() => {
              void retry();
            }}
          >
            Retry
          </Button>
        ) : undefined
      }
    >
      <Typography variant="body2">
        {conversation.error?.message ?? "The last turn failed."}
      </Typography>
      {canRetry ? null : (
        <Typography variant="body2" sx={{ mt: 0.5 }}>
          An execution manager can retry
        </Typography>
      )}
      {error ? (
        <Typography variant="body2" sx={{ mt: 0.5 }}>
          {error}
        </Typography>
      ) : null}
    </Alert>
  );
}
