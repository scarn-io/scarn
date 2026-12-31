"use client";

/**
 * Unsent text whose visit a new attempt replaced. That visit now only shows
 * in a read-only earlier attempt, and the text may no longer apply to the new
 * one, so it is shown on the step's new visit for the person to take up or
 * discard; it never moves by itself.
 */

import { Box, Button, Stack, Typography } from "@mui/material";
import { useEffect, useId, useState } from "react";
import type {
  NodeVisitContract,
  PipelineExecutionContract,
} from "@scarn/api/frontend-contracts";
import { focusStepFooter } from "./page-focus";
import { lastAttemptShowing, latestAttemptNumber } from "./run-attempt-view";
import {
  useAllStepDrafts,
  type StepDraftEntry,
  type StepDraftKind,
} from "./step-drafts";

const DRAFT_NAMES: Record<StepDraftKind, string> = {
  steer: "message",
  ask: "question",
  reply: "reply",
};

export type ReplacedDraft = {
  entry: StepDraftEntry;
  /** The last attempt that shows the visit it was written on. */
  attemptNumber: number;
  otherLane: boolean;
};

/**
 * The replaced drafts to offer on a node's visit: those written on the node in
 * the same lane, and those whose lane has no current visit to the node, since
 * splitting again makes new lanes. A visit the latest attempt still shows, as
 * runs from before attempts have, keeps its draft. `run` is the whole run.
 */
export function replacedDraftsFor(
  run: Pick<PipelineExecutionContract, "visits" | "attempts" | "attemptNumber">,
  entries: readonly StepDraftEntry[],
  nodeId: string,
  visit: Pick<NodeVisitContract, "laneId"> | null,
): ReplacedDraft[] {
  const nodeVisits = run.visits.filter(
    (candidate) => candidate.nodeId === nodeId,
  );
  return entries.flatMap((entry) => {
    const source = nodeVisits.find(({ id }) => id === entry.visitId);
    if (source?.status !== "superseded") return [];
    if (entry.sending || entry.body.trim() === "") return [];
    const attemptNumber = lastAttemptShowing(run, source);
    if (attemptNumber >= latestAttemptNumber(run)) return [];
    const otherLane = visit !== null && visit.laneId !== source.laneId;
    const laneIsCurrent = nodeVisits.some(
      ({ status, laneId }) =>
        status !== "superseded" && laneId === source.laneId,
    );
    if (otherLane && laneIsCurrent) return [];
    return [{ entry, attemptNumber, otherLane }];
  });
}

const captionOf = ({ entry, attemptNumber, otherLane }: ReplacedDraft) =>
  `Unsent ${DRAFT_NAMES[entry.kind]} from attempt #${String(attemptNumber)}${otherLane ? ", in another lane" : ""}`;

const visuallyHiddenSx = {
  position: "absolute",
  width: "1px",
  height: "1px",
  overflow: "hidden",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
} as const;

export function ReplacedDrafts({
  run,
  nodeId,
  visit,
  canContinue,
}: {
  run: PipelineExecutionContract;
  nodeId: string;
  visit: NodeVisitContract | null;
  /** The composers that can take text on this visit now. */
  canContinue: readonly StepDraftKind[];
}) {
  const { entries, moveTo, discard } = useAllStepDrafts();
  const drafts = replacedDraftsFor(run, entries, nodeId, visit);
  return (
    <>
      <Announcement text={drafts.map(captionOf).join(". ")} />
      {drafts.map((draft) => (
        <ReplacedDraftBox
          key={`${draft.entry.kind}:${draft.entry.visitId}`}
          draft={draft}
          onContinue={
            visit && canContinue.includes(draft.entry.kind)
              ? () => {
                  moveTo(draft.entry, visit.id);
                }
              : null
          }
          onDiscard={() => {
            discard(draft.entry);
            focusStepFooter();
          }}
        />
      ))}
    </>
  );
}

/** Screen readers read a live region only when it changes after it appeared. */
function Announcement({ text }: { text: string }) {
  const [announced, setAnnounced] = useState("");
  useEffect(() => {
    setAnnounced(text);
  }, [text]);
  return (
    <Box role="status" sx={visuallyHiddenSx}>
      {announced}
    </Box>
  );
}

function ReplacedDraftBox({
  draft,
  onContinue,
  onDiscard,
}: {
  draft: ReplacedDraft;
  /** `null` while the visit can't take the text. */
  onContinue: (() => void) | null;
  onDiscard: () => void;
}) {
  const { body, quote } = draft.entry;
  const id = useId();
  const captionId = `${id}-caption`;
  const continueId = `${id}-continue`;
  const discardId = `${id}-discard`;
  return (
    <Box
      role="group"
      aria-labelledby={captionId}
      data-testid="replaced-draft"
      sx={{
        mt: 1,
        mb: 1.5,
        px: 2,
        py: 1.25,
        borderRadius: 2,
        border: 1,
        borderColor: "divider",
      }}
    >
      <Typography id={captionId} variant="caption" color="text.secondary">
        {captionOf(draft)}
      </Typography>
      {quote ? (
        <Typography
          variant="body2"
          noWrap
          sx={{
            mt: 0.5,
            pl: 1.25,
            borderLeft: 2,
            borderColor: "text.disabled",
            color: "text.secondary",
          }}
        >
          {quote}
        </Typography>
      ) : null}
      <Typography
        variant="body2"
        tabIndex={0}
        sx={{
          mt: 0.5,
          maxHeight: 160,
          overflowY: "auto",
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
        }}
      >
        {body}
      </Typography>
      <Stack direction="row" spacing={1} sx={{ mt: 0.5, ml: -0.5 }}>
        {onContinue ? (
          <Button
            id={continueId}
            aria-labelledby={`${continueId} ${captionId}`}
            size="small"
            onClick={onContinue}
          >
            Continue writing
          </Button>
        ) : null}
        <Button
          id={discardId}
          aria-labelledby={`${discardId} ${captionId}`}
          size="small"
          color="inherit"
          onClick={onDiscard}
        >
          Discard
        </Button>
      </Stack>
    </Box>
  );
}
