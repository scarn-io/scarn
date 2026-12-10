"use client";

/**
 * The part of a run section around a continuation: whether it restored the
 * agent's session.
 */

import { Typography } from "@mui/material";
import { sessionNote, type StepThreadRun } from "./step-thread-model";

/** Whether the run picked up its agent session or the transcript. */
export function SessionNoteLine({ run }: { run: StepThreadRun }) {
  const note = sessionNote(run);
  if (!note) return null;
  return (
    <Typography
      variant="body2"
      data-testid="session-note"
      sx={{ color: run.sessionRestored ? "text.disabled" : "warning.main" }}
    >
      {note}
    </Typography>
  );
}
