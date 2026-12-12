"use client";

import {
  Alert,
  Box,
  ButtonBase,
  CircularProgress,
  IconButton,
  InputBase,
  Stack,
  Typography,
} from "@mui/material";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { useState } from "react";
import { colors } from "@scarn/design-tokens";
import {
  MachinePresenceLine,
  type MachinePresenceHint,
} from "@/components/machines/machine-presence-hint";
import type { BuilderStartersState } from "./use-builder-starters";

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

function StarterList({
  starters,
  picking,
  onPick,
}: {
  starters: BuilderStartersState;
  picking: string | null;
  onPick: (key: string) => void;
}) {
  if (starters.status === "loading") {
    return (
      <Stack sx={{ alignItems: "center", py: 3 }}>
        <CircularProgress size={20} aria-label="Loading starters" />
      </Stack>
    );
  }
  if (starters.status === "error") {
    return <Alert severity="error">{starters.message}</Alert>;
  }
  return (
    <Box
      component="ul"
      aria-label="Starters"
      sx={{
        listStyle: "none",
        m: 0,
        p: 0,
        borderTop: 1,
        borderColor: colors.borderMuted,
      }}
    >
      {starters.starters.map((starter) => (
        <li key={starter.key}>
          <ButtonBase
            onClick={() => {
              onPick(starter.key);
            }}
            disabled={picking !== null}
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
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography
                sx={{ fontSize: 14, fontWeight: 600, color: colors.text }}
              >
                {starter.name}
              </Typography>
              <Typography sx={{ fontSize: 13, color: colors.textMuted }} noWrap>
                {starter.pitch}
              </Typography>
            </Box>
            {picking === starter.key ? (
              <CircularProgress size={16} aria-label="Opening starter" />
            ) : (
              <ChevronRightIcon
                className="chev"
                sx={{ fontSize: 18, color: colors.textDim }}
              />
            )}
          </ButtonBase>
        </li>
      ))}
    </Box>
  );
}

/**
 * The builder's start screen: a centred heading, the prompt box and the
 * starters. Describing calls `onDescribe` (closed while `presence` is
 * offline); picking a starter calls `onPick`. `picking` is the starter
 * being opened, `describing` whether a description is, and `error` why the
 * last one failed.
 */
export function BuilderStart({
  title,
  starters,
  picking,
  describing,
  error,
  presence,
  onPick,
  onDescribe,
}: {
  title: string;
  starters: BuilderStartersState;
  picking: string | null;
  describing: boolean;
  error: string | null;
  presence: MachinePresenceHint | null;
  onPick: (key: string) => void;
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

      <Stack spacing={1}>
        <Typography sx={{ fontSize: 12.5, color: colors.textDim, px: 1.5 }}>
          Start from a common one
        </Typography>
        <StarterList
          starters={starters}
          picking={describing ? "" : picking}
          onPick={onPick}
        />
      </Stack>
    </Stack>
  );
}
