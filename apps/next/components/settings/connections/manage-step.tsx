"use client";

import type { ReactNode } from "react";
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Stack,
  Typography,
} from "@mui/material";
import {
  CAPABILITY_LABELS,
  type Capability,
  type ConnectMethod,
  type ServiceRow,
} from "./connections-model";
import {
  DialogHeader,
  RowBadges,
  ServiceIcon,
  StateDot,
} from "./dialog-chrome";
import { GitHubAppSection } from "./github-app-section";

export type CapabilityDetailsContext = {
  row: ServiceRow;
  capability: Capability;
};
export type CapabilityActionsContext = CapabilityDetailsContext & {
  onConnect: (method: ConnectMethod) => void;
};
export type CapabilitySlots = {
  renderCapabilityDetails: (context: CapabilityDetailsContext) => ReactNode;
  renderCapabilityActions: (context: CapabilityActionsContext) => ReactNode;
};

export function methodLabel(method: ConnectMethod): string {
  return method.type === "apiKey"
    ? method.label
    : method.install
      ? "Install app"
      : "Sign in";
}

export function ManageStep({
  row,
  canWrite,
  onConnect,
  onClose,
  renderCapabilityDetails,
  renderCapabilityActions,
}: CapabilitySlots & {
  row: ServiceRow;
  canWrite: boolean;
  onConnect: (capability: Capability, method: ConnectMethod) => void;
  onClose: () => void;
}) {
  return (
    <>
      <DialogHeader
        icon={<ServiceIcon serviceKey={row.key} label={row.label} />}
        title={row.label}
        subtitle={
          row.accounts.length ? row.accounts.join(" · ") : "Not connected yet."
        }
        onClose={onClose}
      />
      <Stack spacing={1.5} sx={{ px: 3, py: 1.5, overflowY: "auto" }}>
        <Stack
          direction="row"
          spacing={0.75}
          useFlexGap
          sx={{ flexWrap: "wrap" }}
        >
          <RowBadges row={row} />
        </Stack>
        {row.capabilities.map((capability) => (
          <Box
            key={capability.key}
            sx={{ border: 1, borderColor: "divider", borderRadius: 1.5, p: 2 }}
          >
            <Stack direction="row" spacing={1} alignItems="center">
              <StateDot state={capability.state} />
              <Typography variant="subtitle2">
                {CAPABILITY_LABELS[capability.key]}
              </Typography>
              <Typography
                variant="caption"
                color="text.secondary"
                sx={{ flex: 1, textAlign: "right" }}
              >
                {capability.summary}
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {capability.purpose}
            </Typography>
            {capability.state === "disabled" && capability.disabledReason ? (
              <Alert severity="error" variant="outlined" sx={{ mt: 1.5 }}>
                <AlertTitle>
                  {CAPABILITY_LABELS[capability.key]} are off
                </AlertTitle>
                {capability.disabledReason}
              </Alert>
            ) : null}
            {capability.details.length ? (
              <Box
                component="ul"
                sx={{ pl: 2.5, my: 1, "& li": { typography: "body2" } }}
              >
                {capability.details.map((detail, index) => (
                  <li key={`${String(index)}-${detail}`}>{detail}</li>
                ))}
              </Box>
            ) : null}
            {capability.githubApp ? (
              <GitHubAppSection
                view={capability.githubApp}
                installMethod={capability.methods.find(
                  (method) => method.type === "popup",
                )}
                canWrite={canWrite}
                offerInstall={capability.state === "disabled"}
                onConnect={(method) => {
                  onConnect(capability, method);
                }}
              />
            ) : null}
            {renderCapabilityDetails({ row, capability })}
            {canWrite ? (
              <Stack spacing={1} sx={{ mt: 1 }}>
                {capability.state === "off" ? (
                  capability.methods.length ? (
                    capability.methods.map((method) => (
                      <Button
                        key={method.id}
                        size="small"
                        variant="contained"
                        onClick={() => {
                          onConnect(capability, method);
                        }}
                      >
                        Connect — {methodLabel(method)}
                      </Button>
                    ))
                  ) : (
                    <Typography variant="caption" color="text.secondary">
                      {capability.unavailableText ??
                        "Not available on this server"}
                    </Typography>
                  )
                ) : null}
                {renderCapabilityActions({
                  row,
                  capability,
                  onConnect: (method) => {
                    onConnect(capability, method);
                  },
                })}
              </Stack>
            ) : null}
          </Box>
        ))}
      </Stack>
      <Stack direction="row" justifyContent="flex-end" sx={{ p: 2 }}>
        <Button variant="outlined" color="inherit" onClick={onClose}>
          Done
        </Button>
      </Stack>
    </>
  );
}
