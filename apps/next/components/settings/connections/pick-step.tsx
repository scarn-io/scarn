"use client";

import type { ReactNode } from "react";
import {
  Box,
  ButtonBase,
  InputBase,
  Stack,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import SearchIcon from "@mui/icons-material/Search";
import type { Capability, ServiceRow } from "./connections-model";
import {
  DialogHeader,
  KindBadge,
  RowBadges,
  ServiceIcon,
  StateDot,
} from "./dialog-chrome";

export type ConnectionFilter = "all" | "webhooks" | "tools";
export type PickerEntry = { row: ServiceRow; capability: Capability };

export function PickStep({
  services,
  query,
  filter,
  onQueryChange,
  onFilterChange,
  onPick,
  onClose,
  customConnection,
}: {
  services: ServiceRow[];
  query: string;
  filter: ConnectionFilter;
  onQueryChange: (query: string) => void;
  onFilterChange: (filter: ConnectionFilter) => void;
  onPick: (entry: PickerEntry) => void;
  onClose: () => void;
  customConnection?: ReactNode;
}) {
  const needle = query.trim().toLowerCase();
  const shown = services
    .flatMap((row) =>
      row.capabilities.map((capability) => ({ row, capability })),
    )
    .filter(
      ({ row, capability }) =>
        (filter === "all" || capability.key === filter) &&
        [row.label, ...row.accounts].some((text) =>
          text.toLowerCase().includes(needle),
        ),
    )
    .sort((a, b) => a.row.label.localeCompare(b.row.label));

  return (
    <>
      <DialogHeader title="Add connection to project" onClose={onClose} />
      <Stack
        spacing={1}
        sx={{ px: 2, pb: 1, borderBottom: 1, borderColor: "divider" }}
      >
        <Stack direction="row" alignItems="center" spacing={1}>
          <SearchIcon fontSize="small" sx={{ color: "text.secondary" }} />
          <InputBase
            autoFocus
            placeholder="Search services and accounts"
            inputProps={{ "aria-label": "Search services and accounts" }}
            value={query}
            onChange={(event) => {
              onQueryChange(event.target.value);
            }}
            sx={{ flex: 1, fontSize: 14 }}
          />
        </Stack>
        <ToggleButtonGroup
          size="small"
          exclusive
          value={filter}
          aria-label="Connection kind"
          onChange={(_, value: ConnectionFilter | null) => {
            if (value) onFilterChange(value);
          }}
          sx={{
            "& .MuiToggleButton-root": {
              textTransform: "none",
              py: 0.25,
              px: 1.25,
              fontSize: 13,
            },
          }}
        >
          <ToggleButton value="all">All</ToggleButton>
          <ToggleButton value="webhooks">Webhooks</ToggleButton>
          <ToggleButton value="tools">Tools</ToggleButton>
        </ToggleButtonGroup>
      </Stack>
      <Box
        sx={{
          px: 1,
          py: 1.5,
          maxHeight: "60vh",
          minHeight: 240,
          overflowY: "auto",
        }}
      >
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: "block", px: 1, pb: 1 }}
        >
          {filter === "all"
            ? "All services"
            : filter === "webhooks"
              ? "Webhooks: the service tells Scarn when something happens, to start automations"
              : "Tools: steps and chats can use the service while they run"}
        </Typography>
        {shown.map(({ row, capability }) => {
          const connected = capability.state !== "off";
          const unavailable = !connected && capability.methods.length === 0;
          return (
            <ButtonBase
              key={`${row.key}-${capability.key}`}
              disabled={unavailable}
              onClick={() => {
                onPick({ row, capability });
              }}
              sx={{
                width: "100%",
                justifyContent: "flex-start",
                textAlign: "left",
                gap: 1.5,
                p: 1,
                borderRadius: 1.5,
                opacity: unavailable ? 0.5 : 1,
                "&:hover": { bgcolor: "action.hover" },
              }}
            >
              <ServiceIcon serviceKey={row.key} label={row.label} />
              <Box sx={{ flex: 1 }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    {row.label}
                  </Typography>
                  <KindBadge
                    kind={capability.key}
                    disabled={capability.state === "disabled"}
                  />
                  {row.source === "catalog" && !row.flags.length ? null : (
                    <RowBadges row={row} />
                  )}
                </Stack>
                {row.accounts.length ? (
                  <Typography variant="caption" color="text.secondary">
                    {row.accounts.join(" · ")}
                  </Typography>
                ) : null}
                {unavailable ? (
                  <Typography
                    variant="caption"
                    color="text.secondary"
                    sx={{ display: "block" }}
                  >
                    {capability.unavailableText ??
                      "Not available on this server"}
                  </Typography>
                ) : null}
              </Box>
              {connected ? (
                <>
                  <StateDot state={capability.state} />
                  <Typography variant="caption" color="text.secondary">
                    {capability.summary}
                  </Typography>
                </>
              ) : !unavailable ? (
                <AddIcon fontSize="small" sx={{ color: "text.secondary" }} />
              ) : null}
            </ButtonBase>
          );
        })}
        {shown.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ p: 1 }}>
            No service matches.
          </Typography>
        ) : null}
        {customConnection ? (
          <Box sx={{ mt: 1, pt: 1, borderTop: 1, borderColor: "divider" }}>
            {customConnection}
          </Box>
        ) : null}
      </Box>
    </>
  );
}
