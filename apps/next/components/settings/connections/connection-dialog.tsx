"use client";

import type { ReactNode } from "react";
import { Alert, Button, Dialog, Stack } from "@mui/material";
import type {
  Capability,
  CapabilityKey,
  ConnectMethod,
  ServiceRow,
} from "./connections-model";
import { DialogHeader } from "./dialog-chrome";
import { ManageStep, methodLabel, type CapabilitySlots } from "./manage-step";
import { PickStep, type ConnectionFilter } from "./pick-step";

export type DialogStep =
  | { step: "pick" }
  | { step: "custom" }
  | { step: "manage"; serviceKey: string }
  | {
      step: "connect";
      serviceKey: string;
      capability: CapabilityKey;
      methodId?: string;
      from: "pick" | "manage";
    };

export type ConnectContext = {
  row: ServiceRow;
  capability: Capability;
  method: ConnectMethod;
  onBack: () => void;
  onClose: () => void;
  onConnected: () => void;
};

export type CustomConnectContext = {
  onBack: () => void;
  onClose: () => void;
  onConnected: () => void;
};

export type ConnectionDialogSlots = CapabilitySlots & {
  renderConnect: (context: ConnectContext) => ReactNode;
  renderCustomConnection?: (context: CustomConnectContext) => ReactNode;
};

export function ConnectionDialog({
  services,
  current,
  canWrite,
  query,
  filter,
  onQueryChange,
  onFilterChange,
  onNavigate,
  onClose,
  renderConnect,
  renderCustomConnection,
  ...capabilitySlots
}: ConnectionDialogSlots & {
  services: ServiceRow[];
  current: DialogStep;
  canWrite: boolean;
  query: string;
  filter: ConnectionFilter;
  onQueryChange: (query: string) => void;
  onFilterChange: (filter: ConnectionFilter) => void;
  onNavigate: (step: DialogStep) => void;
  onClose: () => void;
}) {
  const row =
    current.step === "pick" || current.step === "custom"
      ? undefined
      : services.find((service) => service.key === current.serviceKey);
  const httpConnect =
    current.step === "connect" &&
    row?.capabilities.some((capability) =>
      capability.targets.some(
        (target) => target.type === "mcp" && target.connection.kind === "http",
      ),
    ) === true;
  const wideManage =
    current.step !== "connect" &&
    row?.capabilities.some((capability) => capability.githubApp) === true;
  const manage = (service: ServiceRow) => {
    onNavigate({ step: "manage", serviceKey: service.key });
  };
  let body: ReactNode;
  if (current.step === "pick" && canWrite) {
    body = (
      <PickStep
        services={services}
        query={query}
        filter={filter}
        onQueryChange={onQueryChange}
        onFilterChange={onFilterChange}
        onClose={onClose}
        customConnection={
          renderCustomConnection ? (
            <Button
              onClick={() => {
                onNavigate({ step: "custom" });
              }}
            >
              Add a custom connection
            </Button>
          ) : null
        }
        onPick={({ row: service, capability }) => {
          if (capability.state !== "off") manage(service);
          else
            onNavigate({
              step: "connect",
              serviceKey: service.key,
              capability: capability.key,
              from: "pick",
            });
        }}
      />
    );
  } else if (current.step === "custom" && canWrite && renderCustomConnection) {
    body = renderCustomConnection({
      onBack: () => {
        onNavigate({ step: "pick" });
      },
      onClose,
      onConnected: onClose,
    });
  } else if (row && (current.step === "manage" || !canWrite)) {
    body = (
      <ManageStep
        {...capabilitySlots}
        row={row}
        canWrite={canWrite}
        onClose={onClose}
        onConnect={(capability, method) => {
          onNavigate({
            step: "connect",
            serviceKey: row.key,
            capability: capability.key,
            methodId: method.id,
            from: "manage",
          });
        }}
      />
    );
  } else if (row && current.step === "connect") {
    const capability = row.capabilities.find(
      (item) => item.key === current.capability,
    );
    const method =
      capability?.methods.find((item) => item.id === current.methodId) ??
      (!current.methodId && capability?.methods.length === 1
        ? capability.methods[0]
        : undefined);
    const onBack = () => {
      if (current.from === "pick") onNavigate({ step: "pick" });
      else manage(row);
    };
    if (capability && method) {
      body = renderConnect({
        row,
        capability,
        method,
        onBack,
        onClose,
        onConnected: () => {
          manage(row);
        },
      });
    } else {
      body = (
        <>
          <DialogHeader
            title={`Connect ${row.label}`}
            subtitle="Choose how to connect"
            onClose={onClose}
          />
          <Stack spacing={1} sx={{ p: 3 }}>
            {capability?.methods.length ? (
              capability.methods.map((item) => (
                <Button
                  key={item.id}
                  variant="outlined"
                  onClick={() => {
                    onNavigate({ ...current, methodId: item.id });
                  }}
                >
                  {methodLabel(item)}
                </Button>
              ))
            ) : (
              <Alert severity="info">
                {capability?.unavailableText ?? "Not available on this server"}
              </Alert>
            )}
            <Button color="inherit" onClick={onBack}>
              Back
            </Button>
          </Stack>
        </>
      );
    }
  } else {
    body = (
      <>
        <DialogHeader title="Connections" onClose={onClose} />
        <Alert severity="info" sx={{ m: 3 }}>
          {current.step === "pick"
            ? "You do not have permission to add connections."
            : "This service is no longer available."}
        </Alert>
      </>
    );
  }
  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth={
        current.step === "pick" ||
        current.step === "custom" ||
        httpConnect ||
        wideManage
          ? "sm"
          : "xs"
      }
      aria-labelledby="connection-dialog-title"
      slotProps={{ paper: { sx: { borderRadius: 3 } } }}
    >
      {body}
    </Dialog>
  );
}
