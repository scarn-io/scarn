"use client";

import { Alert } from "@mui/material";
import { useEffect, useRef } from "react";
import type {
  NodeVisitContract,
  PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import { ConversationMessageBox } from "@/components/conversations/conversation-panel";
import type { ConversationData } from "@/components/conversations/use-conversation";
import { ReplacedDrafts } from "./replaced-drafts";
import { useStepDraft } from "./step-drafts";

/** The reply box of a visit waiting on a person, with its unsent text kept. */
export function StepReplyBox({
  run,
  visit,
  data,
  agentName,
}: {
  /** The whole run, not one attempt's view of it. */
  run: PipelineExecutionContract;
  visit: NodeVisitContract;
  data: ConversationData;
  agentName: string;
}) {
  const { draft, setBody, focused } = useStepDraft("reply", visit.id);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!draft.focus) return;
    inputRef.current?.focus();
    focused();
  }, [draft.focus, focused]);
  return (
    <>
      <ReplacedDrafts
        run={run}
        nodeId={visit.nodeId}
        visit={visit}
        canContinue={draft.body.trim() === "" ? ["reply"] : []}
      />
      {draft.error ? (
        <Alert severity="error" sx={{ mt: 1, py: 0 }}>
          {draft.error}
        </Alert>
      ) : null}
      <ConversationMessageBox
        data={data}
        agentName={agentName}
        draft={[draft.body, setBody]}
        inputRef={inputRef}
      />
    </>
  );
}
