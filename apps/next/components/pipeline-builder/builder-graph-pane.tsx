"use client";

import {
  Alert,
  Box,
  ButtonBase,
  CircularProgress,
  Stack,
  Typography,
} from "@mui/material";
import AccountTreeOutlinedIcon from "@mui/icons-material/AccountTreeOutlined";
import BoltIcon from "@mui/icons-material/Bolt";
import { useMemo, useState } from "react";
import { colors } from "@scarn/design-tokens";
import {
  AutomationRoundView,
  decorateNodeWithIssues,
} from "@scarn/pipeline-studio-ui/view";
import type { PipelineDocument } from "@scarn/sdk/contracts/pipeline-document";
import { TextLink } from "@/components/executions/thread-parts";
import { PipelineGraphView } from "@/components/pipeline-graph/pipeline-graph-view";
import { BuilderSaveButton, BuilderSaveNotice } from "./builder-save-controls";
import { FOCUS_RING } from "./builder-start";
import {
  buildBundleAutomationGraph,
  buildBundlePipelineGraph,
} from "./bundle-graph";
import type { BuilderBundle } from "./rename-bundle-key";
import type { BuilderDrafts, BuilderViewedDraft } from "./use-builder-drafts";
import type { BuilderLatestDraft, BuilderSave } from "./use-builder-session";

const AUTOMATION_COLOR = "#a78bfa";

type View = "pipeline" | "automation";

function stepCount(document: PipelineDocument): number {
  return Object.values(document.nodes).filter(
    (node) => node.kind === "step" || node.kind === "wait",
  ).length;
}

function ViewSwitch({
  view,
  onChange,
}: {
  view: View;
  onChange: (view: View) => void;
}) {
  const option = (
    value: View,
    label: string,
    Icon: typeof BoltIcon,
    color: string,
  ) => (
    <ButtonBase
      onClick={() => {
        onChange(value);
      }}
      aria-pressed={view === value}
      sx={{
        gap: 0.6,
        px: 1.1,
        py: 0.5,
        borderRadius: 1,
        fontSize: 12.5,
        fontWeight: 500,
        color: view === value ? colors.text : colors.textMuted,
        bgcolor: view === value ? colors.borderMuted : "transparent",
        "&:hover": { color: colors.text },
        ...FOCUS_RING,
      }}
    >
      <Icon sx={{ fontSize: 14, color: view === value ? color : "inherit" }} />
      {label}
    </ButtonBase>
  );
  return (
    <Stack
      direction="row"
      spacing={0.25}
      sx={{
        p: 0.25,
        borderRadius: 1.5,
        border: 1,
        borderColor: colors.borderMuted,
        bgcolor: colors.bg,
      }}
    >
      {option("automation", "Automation", BoltIcon, AUTOMATION_COLOR)}
      {option("pipeline", "Pipeline", AccountTreeOutlinedIcon, colors.accent)}
    </Stack>
  );
}

function draftedOn(latest: BuilderLatestDraft | null): string | null {
  if (latest === null || latest.machineName === null) return null;
  return latest.provider === null
    ? `Drafted on ${latest.machineName}`
    : `Drafted on ${latest.machineName} with ${latest.provider}`;
}

function ViewingBanner({
  viewing,
  latest,
  drafts,
}: {
  viewing: BuilderViewedDraft;
  latest: BuilderLatestDraft | null;
  drafts: BuilderDrafts;
}) {
  return (
    <Alert
      severity="info"
      role="status"
      aria-label="Viewing an older draft"
      sx={{ m: 1.5, mb: 0 }}
    >
      <Stack spacing={0.5}>
        <Typography component="span" sx={{ fontSize: 13.5 }}>
          Viewing draft {viewing.number}
          {" · "}
          <TextLink onClick={drafts.back}>Back to latest</TextLink>
          {" · "}
          <TextLink onClick={drafts.restore}>
            {viewing.restoring ? "Restoring…" : "Restore"}
          </TextLink>
        </Typography>
        <Typography component="span" sx={{ fontSize: 12.5 }}>
          {latest === null
            ? "Save saves the latest draft, not this one. Restore makes this the latest draft."
            : `Save saves the latest draft (draft ${String(latest.number)}), not this one. Restore makes this the latest draft.`}
        </Typography>
        {viewing.error === null ? null : (
          <Typography
            component="span"
            role="alert"
            sx={{ fontSize: 12.5, color: colors.dangerFg }}
          >
            {viewing.error}
          </Typography>
        )}
      </Stack>
    </Alert>
  );
}

/**
 * The workspace's graph pane: a toolbar (Automation/Pipeline switch,
 * caption, where the draft was drafted, Save) over the bundle's real,
 * read-only graph, and what the last save said. Validation issues, an
 * ungated side effect among them, show on the node they name. `name`
 * titles a pipeline without a title. With no bundle yet (the designer
 * hasn't drafted) it says the draft appears here, and Save stays disabled.
 * While an older draft is viewed (decision 21) it shows that draft under
 * a "Viewing draft N · Back to latest · Restore" banner, without Save.
 */
export function BuilderGraphPane({
  bundle: latestBundle,
  name,
  save,
  drafts,
}: {
  bundle: BuilderBundle | null;
  name: string;
  save: BuilderSave;
  drafts: BuilderDrafts;
}) {
  const { viewing } = drafts;
  const bundle = viewing === null ? latestBundle : viewing.bundle;
  const [view, setView] = useState<View>("pipeline");
  const pipeline = useMemo(
    () => (bundle === null ? null : buildBundlePipelineGraph(bundle)),
    [bundle],
  );
  const automation = useMemo(
    () => (bundle === null ? null : buildBundleAutomationGraph(bundle, name)),
    [bundle, name],
  );
  const shown: View =
    view === "automation" && automation ? "automation" : "pipeline";

  const steps =
    pipeline?.status === "ready" ? stepCount(pipeline.document) : null;
  const caption =
    pipeline === null
      ? "No draft yet"
      : `${automation ? "New automation + " : ""}new pipeline${
          steps === null ? "" : ` · ${String(steps)} steps`
        }`;
  const drafted = draftedOn(viewing === null ? save.latest : viewing.latest);

  return (
    <Stack sx={{ height: "100%" }}>
      <Stack
        direction="row"
        spacing={1.5}
        useFlexGap
        role="toolbar"
        aria-label="Graph"
        sx={{
          px: 1.5,
          py: 1.25,
          rowGap: 1,
          flexWrap: "wrap",
          alignItems: "center",
          borderBottom: 1,
          borderColor: colors.borderMuted,
          bgcolor: colors.bgElev,
        }}
      >
        {automation ? <ViewSwitch view={shown} onChange={setView} /> : null}
        <Typography
          sx={{
            fontSize: 12,
            color: colors.textDim,
            flex: 1,
            minWidth: 0,
            display: { xs: "none", sm: "block" },
          }}
          noWrap
        >
          {caption}
        </Typography>
        {drafted === null ? null : (
          <Typography
            sx={{ fontSize: 12, color: colors.textDim, minWidth: 0 }}
            noWrap
          >
            {drafted}
          </Typography>
        )}
        {viewing === null ? <BuilderSaveButton save={save} /> : null}
      </Stack>
      {viewing === null ? (
        <BuilderSaveNotice save={save} />
      ) : (
        <ViewingBanner viewing={viewing} latest={save.latest} drafts={drafts} />
      )}
      <Box sx={{ position: "relative", flex: 1, minHeight: 0 }}>
        <Box sx={{ position: "absolute", inset: 0 }}>
          {viewing?.loading === true ? (
            <Stack
              sx={{
                height: "100%",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <CircularProgress size={24} aria-label="Loading draft" />
            </Stack>
          ) : pipeline === null ? (
            <Stack
              sx={{
                height: "100%",
                alignItems: "center",
                justifyContent: "center",
                px: 3,
              }}
            >
              <Typography
                sx={{
                  fontSize: 13.5,
                  color: colors.textMuted,
                  textAlign: "center",
                }}
              >
                The draft appears here as soon as your AI saves one.
              </Typography>
            </Stack>
          ) : shown === "automation" && automation ? (
            automation.status === "ready" ? (
              <AutomationRoundView model={automation.model} />
            ) : (
              <Alert severity="error" sx={{ m: 2 }}>
                {automation.message}
              </Alert>
            )
          ) : pipeline.status === "ready" ? (
            <PipelineGraphView
              nodes={pipeline.nodes}
              edges={pipeline.edges}
              decorateNode={decorateNodeWithIssues}
            />
          ) : (
            <Alert severity="error" sx={{ m: 2 }}>
              {pipeline.message}
            </Alert>
          )}
        </Box>
      </Box>
    </Stack>
  );
}
