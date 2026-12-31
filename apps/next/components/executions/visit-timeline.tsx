"use client";

import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { Box, ButtonBase, Collapse, Stack, Typography } from "@mui/material";
import { useState } from "react";
import { StepRunStatusIcon } from "./step-run-status-icon";
import { visitTiming } from "./visit-labels";
import type { VisitDisplayStatus } from "./visit-status";
import {
  RowButton,
  RowDuration,
  RowText,
  type RowTiming,
} from "./visit-timeline-row";
import {
  findTimelineStep,
  type VisitTimelineEntry,
  type VisitTimelinePass,
  type VisitTimelineStep,
} from "./visit-timeline-entries";

const NONE_CARRIED: ReadonlyMap<string, number> = new Map();

const OPEN_STATUSES: ReadonlySet<VisitDisplayStatus> = new Set([
  "failed",
  "timeout",
  "abandoned",
  "waiting",
]);

/** One nested row under a step: a lane, a pass, or a superseded visit. */
type ChildRow = {
  key: string;
  entry: VisitTimelineEntry;
  /** Every visit the row stands for. */
  entries: readonly VisitTimelineEntry[];
  status: VisitDisplayStatus;
  label: string;
  note: string;
  timing: RowTiming;
  depth: 1 | 2;
};

function passLabel(pass: VisitTimelinePass): string {
  const lanes = pass.lanes.length;
  return lanes > 0
    ? `pass ${String(pass.number)} · ${String(lanes)} ${lanes === 1 ? "lane" : "lanes"}`
    : `pass ${String(pass.number)}`;
}

function laneRows(lanes: readonly VisitTimelineEntry[], depth: 1 | 2) {
  return lanes.map((lane): ChildRow => ({
    key: lane.visit.id,
    entry: lane,
    entries: [lane],
    status: lane.status,
    label: lane.laneName ?? lane.label,
    note: lane.note,
    timing: visitTiming(lane.visit),
    depth,
  }));
}

/**
 * A step's nested rows: earlier passes folded to "pass N" (their lanes under
 * them), the latest pass's lanes by name, or "pass N" for a lone latest pass
 * after a loop. Superseded visits follow when shown.
 */
function childRows(
  step: VisitTimelineStep,
  showSuperseded: boolean,
): ChildRow[] {
  const rows: ChildRow[] = [];
  const latest = step.passes.at(-1);
  const multiple = step.passes.length > 1;
  for (const pass of step.passes) {
    const isLatest = pass === latest;
    if (isLatest && pass.lanes.length > 0) {
      if (multiple) rows.push(passRow(pass));
      rows.push(...laneRows(pass.lanes, multiple ? 2 : 1));
    } else if (multiple) {
      rows.push(passRow(pass));
      if (!isLatest) rows.push(...laneRows(pass.lanes, 2));
    }
  }
  if (showSuperseded) {
    for (const { entry, label } of step.superseded) {
      rows.push({
        key: entry.visit.id,
        entry,
        entries: [entry],
        status: entry.status,
        label,
        note: entry.note,
        timing: visitTiming(entry.visit),
        depth: 1,
      });
    }
  }
  return rows;
}

function passRow(pass: VisitTimelinePass): ChildRow {
  return {
    key: `pass:${pass.entry.visit.id}`,
    entry: pass.entry,
    entries: pass.lanes.length > 0 ? pass.lanes : [pass.entry],
    status: pass.status,
    label: passLabel(pass),
    note: pass.entry.note,
    timing: pass.timing,
    depth: 1,
  };
}

/** The attempt a row's visits were all carried from; `null` when any ran in this one. */
function carriedFrom(
  carried: ReadonlyMap<string, number>,
  entry: VisitTimelineEntry,
  entries: readonly VisitTimelineEntry[],
): number | null {
  return entries.every(({ visit }) => carried.has(visit.id))
    ? (carried.get(entry.visit.id) ?? null)
    : null;
}

function StepGroup({
  step,
  carried,
  selectedVisitId,
  open,
  showSuperseded,
  onToggle,
  onSelect,
  onHover,
}: {
  step: VisitTimelineStep;
  carried: ReadonlyMap<string, number>;
  selectedVisitId: string | null;
  open: boolean;
  showSuperseded: boolean;
  onToggle: () => void;
  onSelect: (entry: VisitTimelineEntry) => void;
  onHover: (nodeId: string | null) => void;
}) {
  const rows = childRows(step, showSuperseded);
  const stepCarriedFrom = carriedFrom(carried, step.entry, step.entries);
  const childSelected =
    open && rows.some((row) => row.entry.visit.id === selectedVisitId);
  const stepActive =
    !childSelected &&
    step.entries.some((entry) => entry.visit.id === selectedVisitId);
  const hover = (hovering: boolean) => {
    onHover(hovering ? step.nodeId : null);
  };
  const mergedLanes = step.entry.mergedLanes;
  const note =
    mergedLanes > 1
      ? `${step.note} · merges ${String(mergedLanes)} lanes`
      : step.note;
  const listId = `visit-timeline-${step.nodeId}`;
  return (
    <Box component="li">
      <Stack direction="row" alignItems="stretch" sx={{ px: 1 }}>
        <RowButton
          active={stepActive}
          indent={1}
          dimmed={step.status === "superseded"}
          onSelect={() => {
            onSelect(step.entry);
          }}
          onHover={hover}
        >
          <StepRunStatusIcon status={step.status} />
          <RowText
            label={step.title}
            note={note}
            status={step.status}
            mono={false}
            struck={step.status === "superseded"}
            carriedFrom={stepCarriedFrom}
          />
          <Stack alignItems="flex-end" sx={{ pt: 0.25 }}>
            <RowDuration timing={step.timing} running={step.running} />
            {step.lanes ? (
              <Typography
                component="span"
                variant="caption"
                color="text.secondary"
                aria-label={`${String(step.lanes.done)} of ${String(step.lanes.total)} lanes succeeded`}
                sx={{ fontVariantNumeric: "tabular-nums" }}
              >
                {step.lanes.done}/{step.lanes.total}
              </Typography>
            ) : null}
          </Stack>
        </RowButton>
        {rows.length > 0 ? (
          <ButtonBase
            onClick={onToggle}
            aria-expanded={open}
            aria-controls={listId}
            aria-label={`${open ? "Collapse" : "Expand"} ${step.title}`}
            sx={{
              width: 28,
              flexShrink: 0,
              alignSelf: "flex-start",
              mt: 0.5,
              height: 28,
              borderRadius: 1.5,
              color: "text.secondary",
              "&:hover": { bgcolor: "var(--color-bg-hover)" },
            }}
          >
            {open ? (
              <ExpandMoreIcon fontSize="small" />
            ) : (
              <ChevronRightIcon fontSize="small" />
            )}
          </ButtonBase>
        ) : (
          <Box sx={{ width: 28, flexShrink: 0 }} />
        )}
      </Stack>
      {rows.length > 0 ? (
        <Collapse in={open} unmountOnExit>
          <Box
            component="ol"
            id={listId}
            aria-label={`${step.title} visits`}
            sx={{ listStyle: "none", m: 0, p: 0 }}
          >
            {rows.map((row) => {
              const superseded = row.status === "superseded";
              return (
                <Box
                  component="li"
                  key={row.key}
                  sx={{ display: "flex", pl: 1, pr: 4.5 }}
                >
                  <RowButton
                    active={row.entry.visit.id === selectedVisitId}
                    indent={row.depth === 1 ? 3.5 : 5.5}
                    dimmed={superseded}
                    onSelect={() => {
                      onSelect(row.entry);
                    }}
                    onHover={hover}
                  >
                    <Box sx={{ display: "flex", transform: "scale(0.85)" }}>
                      <StepRunStatusIcon status={row.status} />
                    </Box>
                    <RowText
                      label={row.label}
                      note={row.note}
                      status={row.status}
                      mono
                      struck={superseded}
                      carriedFrom={
                        stepCarriedFrom === null
                          ? carriedFrom(carried, row.entry, row.entries)
                          : null
                      }
                    />
                    <Box sx={{ pt: 0.25 }}>
                      <RowDuration
                        timing={row.timing}
                        running={row.status === "running"}
                      />
                    </Box>
                  </RowButton>
                </Box>
              );
            })}
          </Box>
        </Collapse>
      ) : null}
    </Box>
  );
}

const opensByDefault = (
  step: VisitTimelineStep,
  selectedNodeId: string | null,
) =>
  step.nodeId === selectedNodeId ||
  OPEN_STATUSES.has(step.status) ||
  step.passes.some((pass) => OPEN_STATUSES.has(pass.status));

/**
 * The run rail's steps: one row per step the run reached, in the order it
 * reached them, with its loop passes and lanes nested and collapsible under
 * it. Visits a rerun superseded nest under their step, behind a toggle, and
 * steps an earlier attempt ran say which one.
 */
export function VisitTimeline({
  entries,
  carried = NONE_CARRIED,
  selectedVisitId,
  onSelect,
  onHover = () => {},
}: {
  entries: readonly VisitTimelineStep[];
  /** Visits carried from an earlier attempt: visit id to its number. */
  carried?: ReadonlyMap<string, number>;
  selectedVisitId: string | null;
  onSelect: (entry: VisitTimelineEntry) => void;
  onHover?: (nodeId: string | null) => void;
}) {
  const [showSuperseded, setShowSuperseded] = useState(false);
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(
    new Map(),
  );
  const supersededCount = entries.reduce(
    (count, step) => count + step.superseded.length,
    0,
  );
  const selectedNodeId =
    findTimelineStep(entries, selectedVisitId)?.nodeId ?? null;
  return (
    <Box sx={{ py: 1 }}>
      <Stack direction="row" alignItems="baseline" sx={{ px: 2, mb: 0.5 }}>
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ fontWeight: 600, flex: 1 }}
        >
          {entries.length === 1
            ? "1 step"
            : `${String(entries.length)} steps, oldest first`}
        </Typography>
        {supersededCount > 0 ? (
          <ButtonBase
            onClick={() => {
              setShowSuperseded((show) => !show);
            }}
            sx={{
              typography: "caption",
              color: "text.secondary",
              "&:hover": { color: "text.primary" },
            }}
          >
            {showSuperseded ? "Hide" : "Show"} {supersededCount} superseded
          </ButtonBase>
        ) : null}
      </Stack>
      {entries.length === 0 ? (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ px: 2, py: 1 }}
        >
          No steps have run yet.
        </Typography>
      ) : (
        <Box
          component="ol"
          aria-label="Steps"
          sx={{ listStyle: "none", m: 0, p: 0 }}
        >
          {entries.map((step) => {
            const open =
              toggled.get(step.nodeId) ?? opensByDefault(step, selectedNodeId);
            return (
              <StepGroup
                key={step.nodeId}
                step={step}
                carried={carried}
                selectedVisitId={selectedVisitId}
                open={open}
                showSuperseded={showSuperseded}
                onToggle={() => {
                  setToggled((previous) =>
                    new Map(previous).set(step.nodeId, !open),
                  );
                }}
                onSelect={onSelect}
                onHover={onHover}
              />
            );
          })}
        </Box>
      )}
    </Box>
  );
}
