"use client";

import { useEffect, useRef, useState } from "react";
import { Alert, Button, Link, Stack, Typography } from "@mui/material";
import { useRouter } from "next/navigation";
import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { apiErrorStatus, parseApiError } from "@/app/_lib/api-error";
import { ConfirmCandidateCard } from "../project-mcp-connection-cards";
import {
  cliReconnectCommand,
  managedConnectionReasonMessage,
  managedConnectionStatusLine,
  revocationMessage,
} from "../project-mcp-connection-messages";
import { ProjectMcpConnectionTools } from "../project-mcp-connection-tools";
import { ProjectMcpConnectionUsage } from "../project-mcp-connection-usage";
import { MachineOverridesNote } from "../project-mcp-machine-overrides-note";
import type { CapabilityDetailsContext } from "./manage-step";
import { loadMcpConnection, mcpConnection } from "./mcp-connection-client";
import { ConnectorDefinitionChange } from "./connector-definition-change";
import { definitionChanged, keyRejected } from "./tools-capability";

/** Safe in the always-rendered details slot: no mutation controls. */
export function McpCapabilityDetails({
  projectId,
  capability,
  canListTools = false,
}: CapabilityDetailsContext & { projectId: string; canListTools?: boolean }) {
  const router = useRouter();
  return (
    <Stack spacing={1}>
      <MachineOverridesNote
        label={capability.connector?.label ?? "this service"}
        count={capability.connector?.machineOverrides ?? 0}
      />
      {capability.targets.flatMap((target) =>
        target.type !== "mcp"
          ? []
          : [
              <Stack
                key={`${target.connection.id}:${String(target.connection.generation)}`}
                spacing={1}
              >
                <Typography variant="body2">
                  {target.connection.name}:{" "}
                  {managedConnectionStatusLine(target.connection)}
                </Typography>
                <Typography variant="caption">
                  {target.connection.resource}
                </Typography>
                {target.connection.reasonCode ? (
                  <Alert severity="warning">
                    {definitionChanged(target.connection) ? (
                      <strong>Needs approval. </strong>
                    ) : null}
                    {managedConnectionReasonMessage(
                      target.connection.reasonCode,
                      target.connection.label,
                    )}
                  </Alert>
                ) : null}
                {definitionChanged(target.connection) &&
                target.connection.projectConnectorId ? (
                  <ConnectorDefinitionChange
                    projectId={projectId}
                    connectionId={target.connection.id}
                  />
                ) : null}
                {keyRejected(target.connection) ? (
                  <Alert severity="error">
                    {target.connection.label} rejected the key (HTTP 401). Save
                    a new key.
                  </Alert>
                ) : null}
                {target.connection.suppliedClient ? (
                  <Typography variant="body2">
                    Reconnect from the CLI:{" "}
                    <code>{cliReconnectCommand(target.connection.name)}</code>
                  </Typography>
                ) : null}
                {canListTools &&
                (target.connection.state === "ready" ||
                  target.connection.state ===
                    "ready_with_pending_reconnect") ? (
                  <ProjectMcpConnectionTools
                    projectId={projectId}
                    connectionId={target.connection.id}
                    label={target.connection.label}
                    onNotReady={() => {
                      router.refresh();
                    }}
                  />
                ) : null}
                <ProjectMcpConnectionUsage
                  key={`${target.connection.id}:${String(target.connection.version)}`}
                  projectId={projectId}
                  connectionId={target.connection.id}
                  showDisconnectImpact={false}
                />
              </Stack>,
            ],
      )}
    </Stack>
  );
}

/** Mount only in the permission-gated actions slot, once per raw MCP target. */
export function McpConnectionActions({
  projectId,
  connection,
  onChange,
  onConfirmed,
  onReconnect,
  confirmOnly = false,
}: {
  projectId: string;
  connection: ManagedConnectionContract;
  onChange: (connection: ManagedConnectionContract) => void;
  onConfirmed?: () => void;
  onReconnect?: (connection: ManagedConnectionContract) => void;
  confirmOnly?: boolean;
}) {
  const router = useRouter();
  const live = useRef(true);
  const locked = useRef(false);
  const [update, setUpdate] = useState<{
    source: ManagedConnectionContract;
    value: ManagedConnectionContract;
  } | null>(null);
  const current = update?.source === connection ? update.value : connection;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [notice, setNotice] = useState<{
    severity: "success" | "warning";
    text: string;
  } | null>(null);
  const [removalUrl, setRemovalUrl] = useState<string | null>(null);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const apply = (next: ManagedConnectionContract) => {
    if (!live.current) return;
    setUpdate({ source: connection, value: next });
    onChange(next);
  };
  const mutate = async (action: "confirm" | "cancel" | "disconnect") => {
    if (locked.current) return;
    const candidate = current.candidate;
    if (action !== "disconnect" && !candidate) return;
    locked.current = true;
    setBusy(true);
    setError(null);
    const fallback = `Couldn't ${action} the connection. Try again.`;
    try {
      const route = mcpConnection(projectId, current.id);
      if (action === "disconnect") {
        const { data, error: apiError } = await route.delete();
        if (apiError) throw new Error(parseApiError(apiError, fallback));
        if (!live.current) return;
        apply(data.connection);
        setDisconnecting(false);
        setRemovalUrl(data.providerRemovalUrl);
        setNotice(
          data.revocation
            ? revocationMessage(data.revocation, current.label)
            : {
                severity: "success",
                text: "Disconnected. Nothing was connected to revoke.",
              },
        );
      } else {
        if (!candidate) return;
        const { data, error: apiError } =
          action === "confirm"
            ? await route.candidate.confirm.post({
                candidateId: parseUuidV7(candidate.id),
                fingerprint: candidate.fingerprint,
                expectedVersion: current.version,
              })
            : await route.candidate.cancel.post({
                candidateId: parseUuidV7(candidate.id),
              });
        if (apiError) {
          const status = apiErrorStatus(apiError);
          if (status === 404 || status === 409) {
            const fresh = await loadMcpConnection(projectId, current.id);
            if (fresh) apply(fresh);
            router.refresh();
          }
          throw new Error(parseApiError(apiError, fallback));
        }
        if (!live.current) return;
        apply(data);
        setNotice({
          severity: "success",
          text:
            action === "confirm"
              ? "Connected"
              : current.account
                ? "Cancelled. The current connection keeps working."
                : "Cancelled. Nothing was connected.",
        });
        if (action === "confirm") onConfirmed?.();
      }
      router.refresh();
    } catch (cause) {
      if (live.current)
        setError(cause instanceof Error ? cause.message : fallback);
    } finally {
      locked.current = false;
      if (live.current) setBusy(false);
    }
  };
  return (
    <Stack spacing={1}>
      {error ? <Alert severity="error">{error}</Alert> : null}
      {notice ? <Alert severity={notice.severity}>{notice.text}</Alert> : null}
      {removalUrl ? (
        <Typography variant="body2">
          To make sure Scarn no longer has access, remove it in{" "}
          <Link href={removalUrl} target="_blank" rel="noopener noreferrer">
            {current.label}&apos;s connections settings
          </Link>
          .
        </Typography>
      ) : null}
      {current.candidate ? (
        <ConfirmCandidateCard
          projectId={projectId}
          connection={current}
          candidate={current.candidate}
          isSaving={busy}
          errorMessage={null}
          onConfirm={() => {
            void mutate("confirm");
          }}
          onCancel={() => {
            void mutate("cancel");
          }}
        />
      ) : null}
      {!confirmOnly ? (
        <>
          {onReconnect &&
          !current.candidate &&
          !current.key &&
          !current.suppliedClient ? (
            <Button
              disabled={busy}
              onClick={() => {
                onReconnect(current);
              }}
            >
              {definitionChanged(current)
                ? `Approve and reconnect ${current.name}`
                : `Reconnect ${current.name}`}
            </Button>
          ) : null}
          {current.state !== "disconnected" ? (
            disconnecting ? (
              <>
                <Alert severity="warning">
                  Disconnect {current.name}? Steps using this connection will
                  stop working.
                </Alert>
                <Button
                  disabled={busy}
                  color="error"
                  onClick={() => {
                    void mutate("disconnect");
                  }}
                >
                  Disconnect now
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setDisconnecting(false);
                  }}
                >
                  Keep connection
                </Button>
              </>
            ) : (
              <Button
                disabled={busy}
                color="error"
                onClick={() => {
                  setDisconnecting(true);
                }}
              >
                Disconnect {current.name}
              </Button>
            )
          ) : null}
        </>
      ) : null}
    </Stack>
  );
}
