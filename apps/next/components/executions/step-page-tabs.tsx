"use client";

/**
 * The step page's URL tab bar (`?view=`): Conversation | Logs | Input &
 * output | Artifacts (N). A wait or end node has no conversation or logs, so
 * its first tab is its own panel (Overview) with Input & output beside it.
 * Input & output needs a visit, and Artifacts a settled one with a task.
 * The bar sticks to the top of the page's scroller; once the header has
 * scrolled away it starts with "status icon · step › lane", and the attempt
 * when it is an earlier one.
 */

import { Box, Divider, Stack, Tab, Tabs, Typography } from "@mui/material";
import { colors } from "@scarn/design-tokens";
import type { NodeVisitContract } from "@scarn/api/frontend-contracts";
import type { ExecutionHeaderStep } from "./execution-header-step";
import { StepRunStatusIcon } from "./step-run-status-icon";
import type { StepView } from "./execution-detail-params";
import { visitArtifactTaskId } from "./step-artifacts-tab";

const TAB_HEIGHT = 40;

/** The sticky tab bar's height, border included; the logs toolbar sticks under it. */
export const STEP_TABS_BAR_HEIGHT = TAB_HEIGHT + 1;

const tabId = (tab: StepView) => `step-tab-${tab}`;
const TAB_PANEL_ID = "step-tabpanel";

/** Props for the element holding the selected tab's body. */
export const stepTabPanelProps = (tab: StepView) => ({
  role: "tabpanel",
  id: TAB_PANEL_ID,
  "aria-labelledby": tabId(tab),
});

/** The tabs a visit has, in order; the first is the page's default. */
export function stepPageTabs(visit: NodeVisitContract | null): StepView[] {
  if (!visit) return ["conversation", "logs"];
  const panelOnly = visit.nodeKind !== "step";
  const tabs: StepView[] = panelOnly
    ? ["conversation", "io"]
    : ["conversation", "logs", "io"];
  if (visitArtifactTaskId(visit) !== null) tabs.push("artifacts");
  return tabs;
}

/** The tab the page shows: `view` when the visit has it, else the first. */
export function activeStepPageTab(
  tabs: readonly StepView[],
  view: StepView,
): StepView {
  return tabs.includes(view) ? view : (tabs[0] ?? "conversation");
}

const tabLabel = (
  tab: StepView,
  visit: NodeVisitContract | null,
  artifactsCount: number | null,
): string => {
  switch (tab) {
    case "conversation":
      return visit && visit.nodeKind !== "step" ? "Overview" : "Conversation";
    case "logs":
      return "Logs";
    case "io":
      return "Input & output";
    case "artifacts":
      return artifactsCount === null
        ? "Artifacts"
        : `Artifacts (${String(artifactsCount)})`;
  }
};

export function StepPageTabs({
  tabs,
  value,
  visit,
  artifactsCount,
  onChange,
  context = null,
  earlierAttempt = null,
}: {
  tabs: readonly StepView[];
  value: StepView;
  visit: NodeVisitContract | null;
  /** `null` until the artifacts have loaded. */
  artifactsCount: number | null;
  onChange: (view: StepView) => void;
  /** Named before the tabs once the header has scrolled away; else `null`. */
  context?: ExecutionHeaderStep | null;
  /** The shown attempt's number when it isn't the latest; else `null`. */
  earlierAttempt?: number | null;
}) {
  return (
    <Stack
      direction="row"
      alignItems="center"
      data-testid="step-tabs-bar"
      sx={{
        position: "sticky",
        top: 0,
        zIndex: 3,
        flexShrink: 0,
        px: { xs: 0.5, md: 1.5 },
        borderBottom: 1,
        borderColor: "divider",
        backgroundColor: "background.paper",
      }}
    >
      {context ? (
        <StepTabsContext step={context} earlierAttempt={earlierAttempt} />
      ) : null}
      <Tabs
        value={value}
        onChange={(_event, next: StepView) => {
          onChange(next);
        }}
        variant="scrollable"
        scrollButtons={false}
        aria-label="Step view"
        sx={{ minHeight: TAB_HEIGHT, minWidth: 0 }}
      >
        {tabs.map((tab) => (
          <Tab
            key={tab}
            value={tab}
            label={tabLabel(tab, visit, artifactsCount)}
            id={tabId(tab)}
            aria-controls={TAB_PANEL_ID}
            sx={{ minHeight: TAB_HEIGHT, py: 0.5, px: 1.5, minWidth: 0 }}
          />
        ))}
      </Tabs>
    </Stack>
  );
}

function StepTabsContext({
  step,
  earlierAttempt,
}: {
  step: ExecutionHeaderStep;
  earlierAttempt: number | null;
}) {
  return (
    <Stack
      direction="row"
      spacing={0.75}
      alignItems="center"
      data-testid="step-tabs-context"
      sx={{ flexShrink: 0, pl: 1, maxWidth: { xs: "55%", md: 360 } }}
    >
      <Box sx={{ display: "flex", flexShrink: 0, transform: "scale(0.85)" }}>
        <StepRunStatusIcon status={step.status} />
      </Box>
      <Typography noWrap sx={{ fontSize: 13.5, fontWeight: 600, minWidth: 0 }}>
        {step.name}
        {step.lane ? (
          <Box
            component="span"
            sx={{
              fontWeight: 400,
              fontFamily: "var(--font-mono)",
              color: "text.secondary",
            }}
          >
            {" › "}
            {step.lane}
          </Box>
        ) : null}
      </Typography>
      {earlierAttempt !== null ? (
        <Typography
          noWrap
          sx={{ fontSize: 13, flexShrink: 0, color: colors.attentionFg }}
        >
          Attempt #{earlierAttempt}
        </Typography>
      ) : null}
      <Divider orientation="vertical" flexItem sx={{ my: 1.25, pl: 0.5 }} />
    </Stack>
  );
}
