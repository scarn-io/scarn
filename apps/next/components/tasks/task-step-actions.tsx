"use client";

/**
 * A step Task's pills under its transcript: "Retry with steering", which
 * reruns the conversation's newest pipeline visit with a message (decisions
 * 19–20), and "Ask a question about this", which starts a Chat about the
 * latest Task. `taskControlsFor` decides which show.
 */

import { useState } from "react";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { parseApiError } from "@/app/_lib/api-error";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import { StepAskComposer } from "@/components/executions/step-ask-composer";
import { StepEndPills } from "@/components/executions/step-end-pills";
import { StepMessageComposer } from "@/components/executions/step-message-composer";
import { taskDisplayName } from "./task-display";
import type { TaskPageData } from "./use-task-page";

export function TaskStepActions({ data }: { data: TaskPageData }) {
  const { controls, task } = data;
  const [mode, setMode] = useState<"pills" | "steer" | "ask">("pills");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const stepName = taskDisplayName(task);

  const steer = async (body: string, quoteText: string | null) => {
    if (!controls.steer) return false;
    setSending(true);
    setError("");
    try {
      await unwrapTreatyResponse(
        getBrowserScarnApiClient()
          .api["pipeline-executions"]({
            pipelineExecutionId: parseUuidV7(controls.steer.pipelineRunId),
          })
          .visits({ visitId: parseUuidV7(controls.steer.visitId) })
          .messages.post(quoteText ? { body, quoteText } : { body }),
      );
      setMode("pills");
      data.reload();
      data.conversation.refetch();
      return true;
    } catch (cause) {
      setError(parseApiError(cause, "Failed to send the message"));
      return false;
    } finally {
      setSending(false);
    }
  };

  if (mode === "ask" && controls.ask) {
    return (
      <StepAskComposer
        context={{
          taskId: controls.latestTaskId,
          stepName,
          workBranch: data.latestRuns.at(-1)?.workBranch ?? null,
        }}
        onCancel={() => {
          setMode("pills");
        }}
      />
    );
  }
  if (mode === "steer" && controls.steer) {
    return (
      <StepMessageComposer
        gate={
          controls.steer.blockedReason
            ? { kind: "disabled", reason: controls.steer.blockedReason }
            : { kind: "ready" }
        }
        rerunSteps={[stepName, "any steps after it"]}
        quote={null}
        onClearQuote={() => {}}
        pending={sending}
        error={error}
        onSend={steer}
        onCancel={() => {
          setMode("pills");
          setError("");
        }}
        autoFocus
      />
    );
  }
  return (
    <StepEndPills
      {...(controls.steer
        ? controls.steer.blockedReason
          ? { retryBlockedReason: controls.steer.blockedReason }
          : {
              onRetry: () => {
                setMode("steer");
              },
            }
        : {})}
      {...(controls.ask
        ? {
            onAsk: () => {
              setMode("ask");
            },
          }
        : {})}
    />
  );
}
