"use client";

import type { MouseEvent } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  Stack,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import {
  buildAllServices,
  buildConnectedRows,
  rowStatus,
  type ConnectionsInput,
  type ServiceRow,
} from "./connections-model";
import {
  ConnectionDialog,
  type ConnectionDialogSlots,
  type DialogStep,
} from "./connection-dialog";
import { KindBadge, RowBadges, ServiceIcon, StateDot } from "./dialog-chrome";
import type { ConnectionFilter } from "./pick-step";
import { keyRejected } from "./tools-capability";
import { shallowPush, shallowReplace } from "./shallow-url";

const STATUS_TEXT = {
  on: "Active",
  attention: "Needs attention",
  off: "Not connected",
} as const;
const DIALOG_PARAMS = [
  "service",
  "connectionCapability",
  "connectionMethod",
  "connectionFrom",
] as const;

/** Row keys a service had before a rename, as old links and bookmarks name them. */
const LEGACY_SERVICE_KEYS: Readonly<Record<string, string>> = {
  github: "github-app",
};

export function readConnectionStep(params: URLSearchParams): DialogStep | null {
  const raw = params.get("service");
  if (!raw) return null;
  const serviceKey = LEGACY_SERVICE_KEYS[raw] ?? raw;
  if (serviceKey === "add") return { step: "pick" };
  if (serviceKey === "custom") return { step: "custom" };
  const capability = params.get("connectionCapability");
  if (capability !== "webhooks" && capability !== "tools")
    return { step: "manage", serviceKey };
  const methodId = params.get("connectionMethod");
  return {
    step: "connect",
    serviceKey,
    capability,
    ...(methodId ? { methodId } : {}),
    from: params.get("connectionFrom") === "pick" ? "pick" : "manage",
  };
}

export function connectionHref(
  pathname: string,
  params: URLSearchParams,
  step: DialogStep | null,
): string {
  const next = new URLSearchParams(params);
  for (const key of DIALOG_PARAMS) next.delete(key);
  if (step) {
    next.set(
      "service",
      step.step === "pick"
        ? "add"
        : step.step === "custom"
          ? "custom"
          : step.serviceKey,
    );
    if (step.step === "connect") {
      next.set("connectionCapability", step.capability);
      next.set("connectionFrom", step.from);
      if (step.methodId) next.set("connectionMethod", step.methodId);
    }
  }
  const query = next.toString();
  return `${pathname}${query ? `?${query}` : ""}`;
}

/** Plain clicks open the dialog in place; modified clicks keep normal link behaviour. */
function openInPlace(event: MouseEvent<HTMLAnchorElement>) {
  if (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  event.preventDefault();
  shallowPush(event.currentTarget.getAttribute("href") ?? "");
}

function ConnectionRow({ row, href }: { row: ServiceRow; href: string }) {
  const rejected = row.capabilities.some((capability) =>
    capability.targets.some(
      (target) => target.type === "mcp" && keyRejected(target.connection),
    ),
  );
  const status = rejected ? "attention" : rowStatus(row);
  return (
    <ButtonBase
      component="a"
      href={href}
      onClick={openInPlace}
      sx={{
        width: "100%",
        justifyContent: "flex-start",
        textAlign: "left",
        gap: 2,
        px: 2,
        py: 1.5,
        "&:hover": { bgcolor: "var(--color-bg-hover)" },
      }}
    >
      <ServiceIcon serviceKey={row.key} label={row.label} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            {row.label}
          </Typography>
          <Typography
            variant="caption"
            color="text.secondary"
            noWrap
            sx={{ minWidth: 0 }}
          >
            {row.accounts.join(" · ")}
          </Typography>
        </Stack>
        <Stack
          direction="row"
          spacing={0.75}
          useFlexGap
          sx={{ mt: 0.75, flexWrap: "wrap" }}
        >
          <RowBadges row={row} />
          {row.capabilities
            .filter((capability) => capability.state !== "off")
            .map((capability) => (
              <KindBadge
                key={capability.key}
                kind={capability.key}
                disabled={capability.state === "disabled"}
              />
            ))}
        </Stack>
      </Box>
      <Stack
        direction="row"
        spacing={0.75}
        alignItems="center"
        sx={{ flexShrink: 0 }}
      >
        <StateDot state={status} />
        <Typography
          variant="caption"
          color="text.secondary"
          sx={{ display: { xs: "none", sm: "block" } }}
        >
          {rejected
            ? "Key rejected"
            : row.flags.includes("needs_approval")
              ? "Needs approval"
              : STATUS_TEXT[status]}
        </Typography>
      </Stack>
      <ChevronRightIcon fontSize="small" sx={{ color: "text.secondary" }} />
    </ButtonBase>
  );
}

export type ConnectionsListProps = ConnectionsInput &
  ConnectionDialogSlots & {
    /** Resolved project settings:write permission, not membership alone. */
    canWrite: boolean;
  };

export function ConnectionsList({
  canWrite,
  renderConnect,
  renderCapabilityDetails,
  renderCapabilityActions,
  renderCustomConnection,
  ...input
}: ConnectionsListProps) {
  const services = buildAllServices(input);
  const connected = buildConnectedRows(input);
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const params = new URLSearchParams(searchParams.toString());
  const current = readConnectionStep(params);
  const rawFilter = params.get("connectionFilter");
  const filter: ConnectionFilter =
    rawFilter === "tools" || rawFilter === "webhooks" ? rawFilter : "all";
  const href = (step: DialogStep | null) =>
    connectionHref(pathname, params, step);
  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value && value !== "all") next.set(key, value);
    else next.delete(key);
    shallowReplace(`${pathname}${next.size ? `?${next.toString()}` : ""}`);
  };
  return (
    <Stack spacing={2}>
      {canWrite ? (
        <Stack direction="row" justifyContent="flex-end">
          <Button
            component="a"
            href={href({ step: "pick" })}
            onClick={openInPlace}
            variant="contained"
            startIcon={<AddIcon />}
          >
            Add connection
          </Button>
        </Stack>
      ) : null}
      {!connected.length ? (
        <Alert severity="info" variant="outlined">
          {canWrite
            ? "Nothing connected yet. Add a connection to start automations or let steps use a service’s tools."
            : "Nothing connected yet. A project member with settings access can add a connection."}
        </Alert>
      ) : (
        <Box
          sx={{
            border: 1,
            borderColor: "divider",
            borderRadius: 1,
            overflow: "hidden",
            "& > *:not(:last-child)": {
              borderBottom: 1,
              borderColor: "divider",
            },
          }}
        >
          {connected.map((row) => (
            <ConnectionRow
              key={row.key}
              row={row}
              href={href({ step: "manage", serviceKey: row.key })}
            />
          ))}
        </Box>
      )}
      {current ? (
        <ConnectionDialog
          services={services}
          current={current}
          canWrite={canWrite}
          query={params.get("connectionSearch") ?? ""}
          filter={filter}
          onQueryChange={(value) => {
            updateFilter("connectionSearch", value);
          }}
          onFilterChange={(value) => {
            updateFilter("connectionFilter", value);
          }}
          onNavigate={(step) => {
            shallowPush(href(step));
          }}
          onClose={() => {
            shallowReplace(href(null));
          }}
          renderConnect={renderConnect}
          renderCapabilityDetails={renderCapabilityDetails}
          renderCapabilityActions={renderCapabilityActions}
          {...(renderCustomConnection ? { renderCustomConnection } : {})}
        />
      ) : null}
    </Stack>
  );
}
