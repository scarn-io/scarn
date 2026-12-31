"use client";

/**
 * The re-run confirmation: says which attempt a re-run starts, what runs
 * again, which waits ask again and what is carried forward (`rerunPreview`),
 * for both "Re-run all steps" and "Re-run from here".
 */

import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import { useId, useMemo } from "react";
import type {
  NodeVisitContract,
  PipelineExecutionContract,
  PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import {
  describeStep,
  rerunPreview,
  type RerunPreviewStep,
} from "./rerun-preview";

/** `all`: from the run's first step; `from-here`: from the selected visit. */
export type RerunScope = "all" | "from-here";

/** Whether what the dialog shows was compared with the run as it is now. */
export type RunCheck =
  | { state: "checking" }
  | { state: "current" }
  | { state: "failed"; error: string };

function StepGroup({
  heading,
  steps,
}: {
  heading: string;
  steps: readonly RerunPreviewStep[];
}) {
  const headingId = useId();
  if (steps.length === 0) return null;
  return (
    <Box>
      <Typography id={headingId} component="h3" variant="subtitle2">
        {heading}
      </Typography>
      <Box
        component="ul"
        aria-labelledby={headingId}
        sx={{ m: 0, mt: 0.5, pl: 2.5 }}
      >
        {steps.map((step) => (
          <li key={step.nodeId}>
            <Typography
              component="span"
              variant="body2"
              sx={{ overflowWrap: "anywhere" }}
            >
              {describeStep(step)}
              {step.waitFor === "reply" ? " · needs a reply" : ""}
            </Typography>
          </li>
        ))}
      </Box>
    </Box>
  );
}

export function RerunDialog({
  execution,
  version,
  visit,
  scope,
  pending,
  error,
  check,
  blockedReason = "",
  onRetryCheck,
  onConfirm,
  onClose,
}: {
  execution: PipelineExecutionContract;
  version: PipelineVersionContract | null;
  /** The visit to re-run from: `startVisit(execution)` when `scope` is `all`. */
  visit: NodeVisitContract;
  scope: RerunScope;
  /** The re-run was sent and hasn't come back; closing doesn't undo it. */
  pending: boolean;
  /** Why the re-run was refused; `""` when it wasn't. */
  error: string;
  /** It can only be confirmed once this is `current`. */
  check: RunCheck;
  /** Why it can't be confirmed any more; `""` when it can. */
  blockedReason?: string;
  onRetryCheck: () => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const preview = useMemo(
    () => rerunPreview(execution, version, visit),
    [execution, version, visit],
  );
  const next = `#${String(preview.attemptNumber)}`;
  const latest = `#${String(execution.attemptNumber)}`;
  const target = describeStep(preview.target);
  const progress = pending
    ? "Closing this doesn't stop it. It opens again if the attempt can't start."
    : check.state === "checking" && blockedReason === ""
      ? "Checking that the run hasn't changed…"
      : "";

  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth="sm"
      aria-labelledby={titleId}
    >
      <DialogTitle id={titleId}>
        {scope === "all" ? "Re-run all steps" : `Re-run from ${target}`}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            {`Starts attempt ${next}${scope === "all" ? ` from ${target}` : ""}. Attempt ${latest} stays in the attempt history.`}
          </Typography>
          <StepGroup heading="Runs again" steps={preview.runsAgain} />
          <StepGroup heading="Asks again" steps={preview.asksAgain} />
          {preview.mayDiffer ? (
            <Typography variant="body2" color="text.secondary">
              Based on what ran last time. This attempt may take a different
              route and run other steps.
            </Typography>
          ) : null}
          <StepGroup heading="Carried forward" steps={preview.carriedForward} />
          {preview.approximate ? (
            <Alert severity="warning">
              This run&apos;s pipeline version couldn&apos;t be loaded, so steps
              listed after the lanes join may be carried forward instead.
            </Alert>
          ) : null}
          {error ? <Alert severity="error">{error}</Alert> : null}
          {blockedReason ? (
            <Alert severity="warning">{blockedReason}</Alert>
          ) : check.state === "failed" && !pending ? (
            <Alert
              severity="error"
              action={
                <Button color="inherit" size="small" onClick={onRetryCheck}>
                  Try again
                </Button>
              }
            >
              {`Couldn't check whether the run has changed, so it can't be re-run yet. ${check.error}`}
            </Alert>
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Typography
          role="status"
          variant="caption"
          color="text.secondary"
          sx={{ flex: 1 }}
        >
          {progress}
        </Typography>
        <Button color="inherit" onClick={onClose}>
          {pending ? "Close" : "Cancel"}
        </Button>
        <Button
          variant="contained"
          onClick={onConfirm}
          disabled={
            pending || blockedReason !== "" || check.state !== "current"
          }
        >
          {pending ? "Starting…" : `Start attempt ${next}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
