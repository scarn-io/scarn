"use client";

import { Alert, Box, CircularProgress, Typography } from "@mui/material";
import { Prose } from "@/components/executions/prose";
import { previewTypeOf, type PreviewType } from "./artifact-preview-type";
import type { ArtifactUrlState } from "./use-artifact-download-url";
import { useTextPreview } from "./use-text-preview";

export const EXPIRED_MESSAGE =
  "This file has expired and is no longer available.";
export const DELETED_MESSAGE = "This file was deleted.";
export const NO_PREVIEW_MESSAGE =
  "There's no preview for this file. Download it to open it.";

const MEDIA_SX = {
  display: "block",
  maxWidth: "100%",
  maxHeight: 480,
  borderRadius: 1,
  border: 1,
  borderColor: "divider",
  backgroundColor: "action.hover",
} as const;

const TEXT_SX = {
  m: 0,
  p: 1.5,
  maxHeight: 480,
  overflow: "auto",
  borderRadius: 1,
  border: 1,
  borderColor: "divider",
  backgroundColor: "action.hover",
  fontFamily: "var(--font-mono)",
  fontSize: 12.5,
  lineHeight: 1.6,
  whiteSpace: "pre",
} as const;

function Loading() {
  return (
    <Box sx={{ display: "flex", alignItems: "center", gap: 1, py: 1 }}>
      <CircularProgress size={14} />
      <Typography variant="caption" color="text.secondary">
        Loading preview…
      </Typography>
    </Box>
  );
}

function NoPreview() {
  return (
    <Typography variant="body2" color="text.secondary">
      {NO_PREVIEW_MESSAGE}
    </Typography>
  );
}

const prettyJson = (text: string): string => {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};

function TextPreview({
  type,
  url,
  name,
}: {
  type: Extract<PreviewType, "markdown" | "json" | "code">;
  url: string;
  name: string;
}) {
  const state = useTextPreview(url);
  if (state.status === "loading") return <Loading />;
  if (state.status === "too-large") return <NoPreview />;
  if (state.status === "error") {
    return (
      <Alert severity="warning">Could not load this file&apos;s preview.</Alert>
    );
  }
  if (type === "markdown") {
    return (
      <Box
        aria-label={name}
        sx={{
          p: 2,
          borderRadius: 1,
          border: 1,
          borderColor: "divider",
        }}
      >
        <Prose text={state.text} />
      </Box>
    );
  }
  return (
    <Box component="pre" aria-label={name} sx={TEXT_SX}>
      <code>{type === "json" ? prettyJson(state.text) : state.text}</code>
    </Box>
  );
}

/**
 * Inline preview for an artifact or file: `<video>`/`<img>` for media, and
 * rendered markdown, formatted JSON or plain code for text up to 1 MiB.
 * Anything else shows a "no preview" note.
 */
export function ArtifactMediaPreview({
  kind,
  name,
  state,
  contentType,
  sizeBytes,
}: {
  kind: string;
  name: string;
  state: ArtifactUrlState;
  contentType?: string | null;
  sizeBytes?: number | null;
}) {
  if (state.status === "loading") return <Loading />;
  if (state.status === "expired") {
    return <Alert severity="info">{EXPIRED_MESSAGE}</Alert>;
  }
  if (state.status === "error") {
    return <Alert severity="warning">{state.message}</Alert>;
  }
  const type = previewTypeOf({ kind, name, contentType, sizeBytes });
  if (type === "none") return <NoPreview />;
  if (state.url === null) {
    return (
      <Typography variant="caption" color="text.secondary">
        Preview isn&apos;t available for this storage backend.
      </Typography>
    );
  }
  if (type === "video") {
    return (
      <Box
        component="video"
        controls
        preload="metadata"
        src={state.url}
        aria-label={name}
        sx={MEDIA_SX}
      />
    );
  }
  if (type === "image") {
    return <Box component="img" src={state.url} alt={name} sx={MEDIA_SX} />;
  }
  return (
    <TextPreview key={state.url} type={type} url={state.url} name={name} />
  );
}
