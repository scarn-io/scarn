"use client";

import {
  Alert,
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  IconButton,
  InputBase,
  Menu,
  MenuItem,
  Stack,
  Typography,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import CheckIcon from "@mui/icons-material/Check";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import NextLink from "next/link";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { useState } from "react";
import { colors } from "@scarn/design-tokens";
import {
  MachinePresenceLine,
  type MachinePresenceHint,
} from "@/components/machines/machine-presence-hint";
import type { LibraryEntryContract } from "@scarn/core/pipeline-definitions/library/contracts/library-contracts";
import { isOpenable, libraryTags, type LibraryState } from "./use-library";

export const FOCUS_RING = {
  "&.Mui-focusVisible": {
    outline: `2px solid ${colors.accent}`,
    outlineOffset: 2,
  },
};

const PROMPT_LABEL = "Describe what should happen, and when";

/**
 * The prompt box: Enter (or the arrow) describes the pipeline, which opens
 * a designer chat. Closed while no machine is online for the project.
 */
function PromptBox({
  presence,
  describing,
  onDescribe,
}: {
  presence: MachinePresenceHint | null;
  describing: boolean;
  onDescribe: (body: string) => void;
}) {
  const [body, setBody] = useState("");
  const offline = presence?.kind === "offline";
  const canSend = !offline && !describing && body.trim() !== "";
  const send = () => {
    if (canSend) onDescribe(body.trim());
  };
  return (
    <Stack spacing={0.75}>
      <Stack
        direction="row"
        sx={{
          alignItems: "flex-end",
          border: 1,
          borderColor: colors.border,
          borderRadius: 3,
          bgcolor: colors.bgElev,
          pr: 1,
          pb: 1,
          "&:focus-within": { borderColor: colors.textDim },
        }}
      >
        <InputBase
          multiline
          minRows={3}
          fullWidth
          disabled={offline || describing}
          value={body}
          onChange={(event) => {
            setBody(event.target.value);
          }}
          onKeyDown={(event) => {
            if (
              event.key !== "Enter" ||
              event.shiftKey ||
              event.nativeEvent.isComposing
            ) {
              return;
            }
            event.preventDefault();
            send();
          }}
          placeholder={PROMPT_LABEL}
          inputProps={{ "aria-label": PROMPT_LABEL }}
          sx={{ px: 2, py: 1.5, fontSize: 14.5, lineHeight: 1.5 }}
        />
        <IconButton
          aria-label="Describe it"
          disabled={!canSend}
          onClick={send}
          sx={{
            width: 34,
            height: 34,
            flexShrink: 0,
            bgcolor: colors.text,
            color: colors.bg,
            "&:hover": { bgcolor: colors.textMuted },
            "&.Mui-disabled": { bgcolor: colors.borderMuted },
          }}
        >
          {describing ? (
            <CircularProgress size={16} aria-label="Opening chat" />
          ) : (
            <ArrowUpwardIcon sx={{ fontSize: 18 }} />
          )}
        </IconButton>
      </Stack>
      {presence === null ? null : (
        <Box sx={{ px: 1 }}>
          <MachinePresenceLine hint={presence} />
        </Box>
      )}
    </Stack>
  );
}

function TagFilter({
  tags,
  active,
  tagHref,
}: {
  tags: string[];
  active: string | null;
  tagHref: (tag: string | null) => string;
}) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => {
    setAnchor(null);
  };
  return (
    <>
      <Button
        size="small"
        color="inherit"
        endIcon={<ExpandMoreIcon />}
        aria-haspopup="menu"
        aria-expanded={anchor === null ? undefined : "true"}
        onClick={(event) => {
          setAnchor(event.currentTarget);
        }}
        sx={{
          flexShrink: 0,
          height: 32,
          px: 1.25,
          fontSize: 13,
          fontWeight: 400,
          border: 1,
          borderRadius: 1.5,
          borderColor: active === null ? "divider" : "primary.main",
          color: active === null ? "text.secondary" : "text.primary",
          backgroundColor: (theme) =>
            active === null
              ? "transparent"
              : alpha(theme.palette.primary.main, 0.08),
        }}
      >
        {active === null ? "Tag" : `Tag: ${active}`}
      </Button>
      <Menu
        anchorEl={anchor}
        open={anchor !== null}
        onClose={close}
        slotProps={{ list: { "aria-label": "Tag" } }}
      >
        {[null, ...tags].map((tag) => (
          <MenuItem
            key={tag ?? ""}
            component={NextLink}
            href={tagHref(tag)}
            selected={tag === active}
            onClick={close}
            sx={{ fontSize: 13.5, gap: 1 }}
          >
            <Box component="span" sx={{ flex: 1 }}>
              {tag ?? "Any tag"}
            </Box>
            {tag === active ? <CheckIcon sx={{ fontSize: 16 }} /> : null}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

function LibraryRow({
  entry,
  picking,
  onPick,
}: {
  entry: LibraryEntryContract;
  picking: string | null;
  onPick: (ref: string) => void;
}) {
  const openable = isOpenable(entry);
  return (
    <ButtonBase
      onClick={() => {
        onPick(entry.ref);
      }}
      disabled={picking !== null || !openable}
      sx={{
        width: "100%",
        justifyContent: "flex-start",
        gap: 1.5,
        px: 1.5,
        py: 1.5,
        textAlign: "left",
        borderBottom: 1,
        borderColor: colors.borderMuted,
        "&:hover": { bgcolor: colors.bgHover },
        "&:hover .chev": { color: colors.text },
        ...FOCUS_RING,
      }}
    >
      <Box sx={{ flex: 1, minWidth: 0, opacity: openable ? 1 : 0.6 }}>
        <Typography sx={{ fontSize: 14, fontWeight: 600, color: colors.text }}>
          {entry.name}
        </Typography>
        <Typography sx={{ fontSize: 13, color: colors.textMuted }} noWrap>
          {entry.pitch}
        </Typography>
        {openable || entry.unavailableReason === null ? null : (
          <Typography sx={{ fontSize: 12, color: colors.textDim }}>
            Can’t open in the builder yet: {entry.unavailableReason}
          </Typography>
        )}
      </Box>
      {picking === entry.ref ? (
        <CircularProgress size={16} aria-label="Opening entry" />
      ) : openable ? (
        <ChevronRightIcon
          className="chev"
          sx={{ fontSize: 18, color: colors.textDim }}
        />
      ) : null}
    </ButtonBase>
  );
}

/**
 * The Library: every catalog entry, starters first, narrowed by the
 * toolbar's tag filter (`?tag=`). Entries the builder can't open are listed
 * disabled with the reason.
 */
function LibraryList({
  library,
  tag,
  tagHref,
  picking,
  onPick,
}: {
  library: LibraryState;
  tag: string | null;
  tagHref: (tag: string | null) => string;
  picking: string | null;
  onPick: (ref: string) => void;
}) {
  if (library.status === "loading") {
    return (
      <Stack sx={{ alignItems: "center", py: 3 }}>
        <CircularProgress size={20} aria-label="Loading the library" />
      </Stack>
    );
  }
  if (library.status === "error") {
    return <Alert severity="error">{library.message}</Alert>;
  }
  const shown =
    tag === null
      ? library.entries
      : library.entries.filter((entry) => entry.tags.includes(tag));
  return (
    <Stack spacing={1}>
      <Stack
        direction="row"
        spacing={1}
        sx={{ alignItems: "center", flexWrap: "wrap", px: 1.5 }}
      >
        <Typography
          component="h2"
          sx={{ fontSize: 13, fontWeight: 600, color: colors.text, flex: 1 }}
        >
          Library
        </Typography>
        <TagFilter
          tags={libraryTags(library.entries)}
          active={tag}
          tagHref={tagHref}
        />
      </Stack>
      <Box
        component="ul"
        aria-label="Library"
        sx={{
          listStyle: "none",
          m: 0,
          p: 0,
          borderTop: 1,
          borderColor: colors.borderMuted,
        }}
      >
        {shown.map((entry) => (
          <li key={entry.ref}>
            <LibraryRow entry={entry} picking={picking} onPick={onPick} />
          </li>
        ))}
      </Box>
      {shown.length === 0 ? (
        <Typography sx={{ fontSize: 13, color: colors.textMuted, px: 1.5 }}>
          Nothing in the library is tagged {tag}.
        </Typography>
      ) : null}
    </Stack>
  );
}

/**
 * The builder's start screen: a centred heading, the prompt box and the
 * Library. Describing calls `onDescribe` (closed while `presence` is
 * offline); picking an entry calls `onPick` with its ref.
 * `picking` is the ref of the entry being opened, `describing` whether a description is, and `error` why the
 * last one failed.
 */
export function BuilderStart({
  title,
  library,
  tag,
  tagHref,
  picking,
  describing,
  error,
  presence,
  onPick,
  onDescribe,
}: {
  title: string;
  library: LibraryState;
  tag: string | null;
  tagHref: (tag: string | null) => string;
  picking: string | null;
  describing: boolean;
  error: string | null;
  presence: MachinePresenceHint | null;
  onPick: (ref: string) => void;
  onDescribe: (body: string) => void;
}) {
  return (
    <Stack
      spacing={5}
      sx={{ maxWidth: 680, mx: "auto", pt: { xs: 2, md: 6 }, pb: 6 }}
    >
      <Stack spacing={1.25} sx={{ textAlign: "center" }}>
        <Typography
          component="h1"
          sx={{
            fontSize: { xs: 24, md: 30 },
            fontWeight: 600,
            letterSpacing: "-0.02em",
            lineHeight: 1.2,
          }}
        >
          {title}
        </Typography>
        <Typography
          sx={{ fontSize: 14.5, color: colors.textMuted, lineHeight: 1.55 }}
        >
          Describe it and your AI drafts it, or start from a common one. It
          asks you before it posts anything.
        </Typography>
      </Stack>

      <PromptBox
        presence={presence}
        describing={describing}
        onDescribe={onDescribe}
      />
      {error === null ? null : <Alert severity="error">{error}</Alert>}

      <LibraryList
        library={library}
        tag={tag}
        tagHref={tagHref}
        picking={describing ? "" : picking}
        onPick={onPick}
      />
    </Stack>
  );
}
