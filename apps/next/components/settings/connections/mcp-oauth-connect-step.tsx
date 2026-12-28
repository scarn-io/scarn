"use client";

import { useRef, useState } from "react";
import { Alert, Button, Stack, TextField } from "@mui/material";
import { useRouter } from "next/navigation";
import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import {
  ConnectorChoiceFields,
  defaultChoices,
} from "../project-mcp-connector-choices";
import {
  promptInjectionNote,
  sharedAuthorityDisclosure,
} from "../project-mcp-connection-messages";
import type { ConnectContext } from "./connection-dialog";
import { DialogHeader } from "./dialog-chrome";
import {
  loadMcpConnection,
  loadMcpConnections,
  mcpSignInStatus,
  startMcpSignIn,
} from "./mcp-connection-client";
import { McpConnectionActions } from "./mcp-capability";
import { SignInFeedback } from "./oauth-connect-step";
import { useNewTabSignIn } from "./use-new-tab-sign-in";

/** Google's agentic-access policy asks us to warn about prompt injection on its Workspace connectors. */
export const isGoogleWorkspaceConnector = (preset: string | null | undefined) =>
  !!preset?.startsWith("google-");

/** Pass an explicit target for multi-account services and custom existing MCP reconnects. */
export function McpOAuthConnectStep({
  projectId,
  connection,
  row,
  capability,
  method,
  onBack,
  onClose,
  onConnected,
}: ConnectContext & {
  projectId: string;
  connection?: ManagedConnectionContract;
}) {
  const router = useRouter();
  const connector = capability.connector;
  const target =
    connection ??
    capability.targets.find((item) => item.type === "mcp")?.connection;
  const fromRepo = connector?.source === "project";
  const [name, setName] = useState(target?.name ?? connector?.id ?? "");
  const [choices, setChoices] = useState(() => ({
    ...defaultChoices(connector?.options ?? []),
    ...connector?.connection?.optionChoices,
  }));
  const [methodId, setMethodId] = useState(method.id);
  const [latest, setLatest] = useState<ManagedConnectionContract | null>(null);
  const attempt = useRef<{
    id: string;
    before: ManagedConnectionContract | null;
  } | null>(null);
  const selected = connector?.auth.find((item) => item.id === methodId);
  const allowed =
    !target?.key &&
    !target?.suppliedClient &&
    (target
      ? true
      : !!connector && selected?.type === "oauth" && selected.available);
  const flow = useNewTabSignIn(async (signal) => {
    if (!attempt.current) return "waiting";
    const current = await loadMcpConnection(projectId, attempt.current.id);
    if (signal.aborted) return "waiting";
    setLatest(current);
    router.refresh();
    return mcpSignInStatus(current, attempt.current.before);
  });
  const start = () => {
    if (!allowed) return;
    void flow.begin(async (signal) => {
      const connections = await loadMcpConnections(projectId);
      const before = connections.find((item) => item.id === target?.id) ?? null;
      signal.throwIfAborted();
      const preset = target?.preset ?? connector?.id;
      if (!target && !preset)
        throw new Error("No sign-in preset is available.");
      const result = await startMcpSignIn(
        projectId,
        target &&
          (before?.state !== "disconnected" ||
            (target.preset === null && !target.projectConnectorId))
          ? { connectionId: target.id }
          : { preset: preset ?? "", name: name.trim(), choices },
      );
      attempt.current = {
        id: result.connectionId,
        before:
          connections.find((item) => item.id === result.connectionId) ?? null,
      };
      if (!signal.aborted) {
        setLatest(null);
        router.refresh();
      }
      return result.authorizationUrl;
    });
  };
  const confirming = flow.status === "confirm" && latest?.candidate;
  return (
    <>
      <DialogHeader title={`Connect ${row.label}`} onClose={onClose} />
      <Stack spacing={2} sx={{ p: 3 }}>
        <Alert severity="warning">{sharedAuthorityDisclosure(row.label)}</Alert>
        {isGoogleWorkspaceConnector(
          target?.preset ?? (fromRepo ? null : connector?.id),
        ) ? (
          <Alert severity="info">{promptInjectionNote(row.label)}</Alert>
        ) : null}
        {!target && flow.status === "idle" ? (
          <>
            {fromRepo ? null : (
              <TextField
                label="Connection name"
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                }}
              />
            )}
            {connector ? (
              <ConnectorChoiceFields
                connector={{
                  ...connector,
                  auth: connector.auth.filter((item) => item.type === "oauth"),
                }}
                choices={choices}
                onChoicesChange={setChoices}
                methodId={methodId}
                onMethodChange={setMethodId}
                disabled={flow.busy}
              />
            ) : null}
          </>
        ) : null}
        {confirming ? (
          <McpConnectionActions
            key={`${latest.id}:${String(latest.version)}`}
            projectId={projectId}
            connection={latest}
            onChange={(next) => {
              setLatest(next);
            }}
            onConfirmed={onConnected}
            confirmOnly
          />
        ) : (
          <SignInFeedback flow={flow} onRetry={start} />
        )}
        {!allowed ? (
          <Alert severity="info">
            This connection cannot sign in from the browser.
          </Alert>
        ) : null}
        {flow.status === "idle" ? (
          <Button
            variant="contained"
            disabled={!allowed || !name.trim() || flow.busy}
            onClick={start}
          >
            Connect
          </Button>
        ) : null}
        {flow.status === "connected" ? (
          <Button onClick={onConnected}>Done</Button>
        ) : null}
        <Button color="inherit" onClick={onBack}>
          Back
        </Button>
      </Stack>
    </>
  );
}
