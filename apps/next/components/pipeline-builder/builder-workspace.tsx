"use client";

import {
  Alert,
  Box,
  Chip,
  CircularProgress,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import NextLink from "next/link";
import { useEffect, useRef } from "react";
import type { RepoConversationState } from "@scarn/api/frontend-contracts";
import { colors } from "@scarn/design-tokens";
import {
  CHAT_POLL_INTERVALS_MS,
  useConversation,
} from "@/components/conversations/use-conversation";
import type { MachinePresenceHint } from "@/components/machines/machine-presence-hint";
import { BuilderChat } from "./builder-chat";
import { BuilderGraphPane } from "./builder-graph-pane";
import { BuilderKeyField } from "./builder-save-controls";
import { LibraryOptionsForm } from "../library/library-options-form";
import { FOCUS_RING } from "./builder-start";
import type { BuilderBundle } from "./rename-bundle-key";
import {
  isBundleOn,
  useBuilderSession,
  type BuilderSave,
} from "./use-builder-session";
import { useBuilderDrafts } from "./use-builder-drafts";
import type { LibraryEntryContract } from "@scarn/core/pipeline-definitions/library/contracts/library-contracts";
import type { OpenableLibraryEntry } from "./use-library";

const TURN_STATES = new Set<RepoConversationState>([
  "queued",
  "running",
  "retry_queued",
]);

/**
 * The designer chat, read on its own polling timer; each read while a turn
 * is active (and the first after it ends) also reads the session's latest
 * draft, so the graph changes mid-turn.
 */
function useDesignerChat(
  sessionId: string,
  save: BuilderSave,
  chatPollIntervalsMs: { active: number; idle: number },
) {
  const chat = useConversation(sessionId, { chatPollIntervalsMs });
  const turn = useRef(false);
  const read = useRef(false);
  const { conversation } = chat;
  const { reload } = save;

  useEffect(() => {
    if (conversation === null) return;
    const active =
      conversation.state !== undefined && TURN_STATES.has(conversation.state);
    const ended = turn.current;
    turn.current = active;
    const first = !read.current;
    read.current = true;
    if ((!active && !ended) || first) return;
    void reload();
  }, [conversation, reload]);

  return chat;
}

function bundleName(bundle: BuilderBundle | null): string {
  const title = bundle?.pipeline["title"];
  const key = bundle?.pipeline["key"];
  if (typeof title === "string") return title;
  return typeof key === "string" ? key : "New pipeline";
}

/**
 * The builder's workspace on one builder session: a header (back to the
 * start screen, name, the starter's trigger, "On" once saved), the graph
 * pane with Save, and the chat column on the right (stacked above the graph
 * on phones). The graph shows the session's latest draft, renames included;
 * the chat column is the session's designer chat.
 */
export function BuilderWorkspace({
  projectId,
  sessionId,
  starter,
  backHref,
  presence,
  library = [],
  chatPollIntervalsMs = CHAT_POLL_INTERVALS_MS,
}: {
  projectId: string;
  sessionId: string;
  starter: OpenableLibraryEntry | null;
  /** The library's entries, for the options schema of the latest draft's pick. */
  library?: LibraryEntryContract[];
  backHref: string;
  /** What to say about the project's machines; `offline` closes the composer. */
  presence: MachinePresenceHint | null;
  chatPollIntervalsMs?: { active: number; idle: number };
}) {
  const save = useBuilderSession(projectId, sessionId, starter);
  const chat = useDesignerChat(sessionId, save, chatPollIntervalsMs);
  const drafts = useBuilderDrafts(projectId, sessionId, save);
  const name = starter?.name ?? bundleName(save.bundle);
  const on = save.state.status === "saved" && isBundleOn(save.state.result);
  const pick = save.latest?.libraryPick ?? null;
  const pickedEntry =
    pick === null
      ? null
      : (library.find((entry) => entry.ref === pick.entryRef) ?? null);
  return (
    <Stack sx={{ flex: 1, minHeight: 0 }}>
      <Stack
        direction="row"
        spacing={1.5}
        sx={{
          alignItems: "center",
          minWidth: 0,
          height: 52,
          flexShrink: 0,
          px: 1.5,
          borderBottom: 1,
          borderColor: colors.border,
        }}
      >
        <Tooltip title="Back to the library">
          <IconButton
            component={NextLink}
            href={backHref}
            size="small"
            aria-label="Back to the library"
            sx={{ color: colors.textMuted, ...FOCUS_RING }}
          >
            <ArrowBackIcon sx={{ fontSize: 18 }} />
          </IconButton>
        </Tooltip>
        <Typography
          component="h1"
          sx={{ fontSize: 16, fontWeight: 600, minWidth: 0 }}
          noWrap
        >
          {name}
        </Typography>
        {starter?.trigger == null ? null : (
          <Typography
            sx={{
              fontSize: 12,
              color: colors.textDim,
              display: { xs: "none", md: "block" },
              minWidth: 0,
            }}
            noWrap
          >
            · {starter.trigger}
          </Typography>
        )}
        <Box sx={{ flex: 1 }} />
        <BuilderKeyField save={save} />
        {on ? (
          <Chip
            label="On"
            size="small"
            color="success"
            variant="outlined"
            sx={{ flexShrink: 0 }}
          />
        ) : null}
      </Stack>
      <Box
        sx={{
          flex: 1,
          minHeight: 0,
          display: "grid",
          gridTemplateColumns: {
            xs: "1fr",
            md: "minmax(0, 1fr) 380px",
            xl: "minmax(0, 1fr) 420px",
          },
          gridTemplateRows: {
            xs: "auto minmax(0, 1fr)",
            md: "minmax(0, 1fr)",
          },
          bgcolor: colors.bgElev,
        }}
      >
        <Box sx={{ minWidth: 0, minHeight: 0, bgcolor: colors.bg }}>
          {save.load.status === "ready" ? (
            <BuilderGraphPane
              bundle={save.bundle}
              name={name}
              save={save}
              drafts={drafts}
            />
          ) : save.load.status === "error" ? (
            <Alert severity="error" sx={{ m: 2 }}>
              {save.load.message}
            </Alert>
          ) : (
            <Stack
              sx={{
                height: "100%",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <CircularProgress size={24} aria-label="Loading draft" />
            </Stack>
          )}
        </Box>
        <Box
          sx={{
            minHeight: 0,
            order: { xs: -1, md: 0 },
            borderLeft: { xs: "none", md: `1px solid ${colors.border}` },
            borderBottom: { xs: `1px solid ${colors.border}`, md: "none" },
          }}
        >
          <BuilderChat
            starter={starter}
            bundle={save.bundle}
            state={save.state}
            chat={chat}
            drafts={drafts}
            presence={presence}
            options={
              pick === null || pickedEntry === null ? null : (
                <LibraryOptionsForm
                  key={`${pick.entryRef}:${String(save.latest?.number)}`}
                  schema={pickedEntry.optionsSchema}
                  options={pick.options}
                  busy={save.state.status === "saving"}
                  onApply={save.setOptions}
                />
              )
            }
          />
        </Box>
      </Box>
    </Stack>
  );
}
