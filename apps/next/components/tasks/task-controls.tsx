"use client";

/**
 * The Task page's sidebar controls (decision 23): Cancel while the latest
 * Task is live, Finish on a paused `turns` Task with no result schema
 * (disabled while a message waits for its next turn), and Retry after a
 * failure or a Cancel. `taskControlsFor` decides which show; each acts on
 * the conversation's latest Task.
 */

import { Alert, Button, Stack, Tooltip } from "@mui/material";
import { useState } from "react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { parseApiError } from "@/app/_lib/api-error";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import { TaskRetryAction } from "./task-retry-action";
import type { TaskPageData } from "./use-task-page";

export const FINISH_WAITING_REASON =
  "A message is waiting for the agent's next turn";

export function TaskControls({
  data,
  onRetried,
}: {
  data: TaskPageData;
  onRetried: () => void;
}) {
  const { controls } = data;
  const [pending, setPending] = useState<"cancel" | "finish" | null>(null);
  const [error, setError] = useState("");

  const act = async (action: "cancel" | "finish") => {
    setPending(action);
    setError("");
    try {
      const route = getBrowserScarnApiClient().api.tasks({
        taskId: parseUuidV7(controls.latestTaskId),
      });
      if (action === "cancel") await unwrapTreatyResponse(route.cancel.post());
      else await unwrapTreatyResponse(route.finish.post());
      data.reload();
      data.conversation.refetch();
    } catch (cause) {
      setError(
        parseApiError(
          cause,
          action === "cancel"
            ? "Failed to cancel the Task"
            : "Failed to finish the Task",
        ),
      );
    } finally {
      setPending(null);
    }
  };

  const finishDisabled = controls.finish?.disabled === true;
  return (
    <Stack spacing={1} alignItems="flex-start" data-testid="task-controls">
      {controls.cancel || controls.finish ? (
        <Stack direction="row" spacing={1}>
          {controls.finish ? (
            <Tooltip title={finishDisabled ? FINISH_WAITING_REASON : ""}>
              <span>
                <Button
                  variant="contained"
                  size="small"
                  disabled={finishDisabled || pending !== null}
                  onClick={() => {
                    void act("finish");
                  }}
                >
                  {pending === "finish" ? "Finishing…" : "Finish"}
                </Button>
              </span>
            </Tooltip>
          ) : null}
          {controls.cancel ? (
            <Button
              variant="outlined"
              size="small"
              color="error"
              disabled={pending !== null}
              onClick={() => {
                void act("cancel");
              }}
            >
              {pending === "cancel" ? "Cancelling…" : "Cancel"}
            </Button>
          ) : null}
        </Stack>
      ) : null}
      {controls.retry ? (
        <TaskRetryAction
          task={{ id: controls.latestTaskId, status: controls.latestStatus }}
          runs={data.latestRuns}
          onRefresh={() => {
            data.reload();
            data.conversation.refetch();
          }}
          onRetried={onRetried}
        />
      ) : null}
      {error ? (
        <Alert severity="error" sx={{ alignSelf: "stretch" }}>
          {error}
        </Alert>
      ) : null}
    </Stack>
  );
}
