"use client";

import type { ReactNode } from "react";
import {
  Avatar,
  Box,
  Chip,
  IconButton,
  Stack,
  Typography,
} from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import GitHubIcon from "@mui/icons-material/GitHub";
import BuildOutlinedIcon from "@mui/icons-material/BuildOutlined";
import WebhookIcon from "@mui/icons-material/Webhook";
import {
  CAPABILITY_LABELS,
  type CapabilityKey,
  type CapabilityState,
} from "./connections-model";

export function ServiceIcon({
  serviceKey,
  label,
}: {
  serviceKey: string;
  label: string;
}) {
  return (
    <Avatar
      variant="rounded"
      sx={{
        width: 32,
        height: 32,
        fontSize: 14,
        fontWeight: 600,
        bgcolor: "action.hover",
        color: "text.primary",
      }}
    >
      {serviceKey.startsWith("github") ? (
        <GitHubIcon fontSize="small" />
      ) : (
        label.charAt(0).toUpperCase()
      )}
    </Avatar>
  );
}

const STATE_COLOR: Record<CapabilityState, string> = {
  on: "success.main",
  attention: "warning.main",
  disabled: "error.main",
  off: "text.disabled",
};

export function StateDot({ state }: { state: CapabilityState }) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        display: "inline-block",
        width: 8,
        height: 8,
        borderRadius: "50%",
        bgcolor: STATE_COLOR[state],
        flexShrink: 0,
      }}
    />
  );
}

export function KindBadge({
  kind,
  disabled = false,
}: {
  kind: CapabilityKey;
  disabled?: boolean;
}) {
  return (
    <Chip
      icon={kind === "webhooks" ? <WebhookIcon /> : <BuildOutlinedIcon />}
      label={
        disabled ? `${CAPABILITY_LABELS[kind]} off` : CAPABILITY_LABELS[kind]
      }
      size="small"
      variant="outlined"
      color={disabled ? "error" : "default"}
      sx={{
        height: 22,
        fontSize: 11,
        fontWeight: 600,
        borderRadius: 1,
        "& .MuiChip-icon": { fontSize: 14, ml: 0.75, mr: -0.25 },
      }}
    />
  );
}

export function DialogHeader({
  title,
  subtitle,
  icon,
  onClose,
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  onClose: () => void;
}) {
  return (
    <Stack direction="row" spacing={1.5} sx={{ px: 3, pt: 2.5, pb: 1 }}>
      {icon}
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography
          id="connection-dialog-title"
          variant="h6"
          sx={{ fontSize: 18, fontWeight: 600 }}
        >
          {title}
        </Typography>
        {subtitle ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {subtitle}
          </Typography>
        ) : null}
      </Box>
      <IconButton
        aria-label="Close"
        size="small"
        onClick={onClose}
        sx={{ alignSelf: "flex-start" }}
      >
        <CloseIcon fontSize="small" />
      </IconButton>
    </Stack>
  );
}
