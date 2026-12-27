"use client";

import { useRef, useState } from "react";
import { Alert, Button, Stack } from "@mui/material";
import { useRouter } from "next/navigation";
import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import {
  managedConnectionReasonMessage,
  sharedAuthorityDisclosure,
} from "../project-mcp-connection-messages";
import type { ConnectContext } from "./connection-dialog";
import { DialogHeader } from "./dialog-chrome";
import { connectHttpConnection } from "./http-connection-client";
import { McpConnectionActions } from "./mcp-capability";
import {
  loadMcpConnection,
  loadMcpConnections,
  mcpSignInStatus,
} from "./mcp-connection-client";
import { SignInFeedback } from "./oauth-connect-step";
import { useNewTabSignIn } from "./use-new-tab-sign-in";

/** Whether `connection` is an HTTP connection that signs in with OAuth 2. */
export const isOAuthHttpConnection = (
  connection: ManagedConnectionContract | null | undefined,
): connection is ManagedConnectionContract =>
  connection?.kind === "http" && !!connection.http?.oauth;

/** Whether signing in again is a reconnect: the connection holds (or held) a grant. */
const holdsGrant = (connection: Pick<ManagedConnectionContract, "state">) =>
  connection.state !== "disconnected" && connection.state !== "connecting";

/**
 * Signs an OAuth HTTP connection in, or reconnects it, in a new tab (ADR
 * 0040, plan decision 13): starts the attempt with `connectHttpConnection`,
 * then checks the connection whenever this tab regains focus until it is
 * ready, asks to confirm a changed account, or fails.
 */
export function HttpOAuthSignIn({
  projectId,
  connection,
  onConnected,
}: {
  projectId: string;
  connection: ManagedConnectionContract;
  onConnected?: () => void;
}) {
  const router = useRouter();
  const [latest, setLatest] = useState<ManagedConnectionContract | null>(null);
  const before = useRef<ManagedConnectionContract | null>(null);
  const flow = useNewTabSignIn(async (signal) => {
    const current = await loadMcpConnection(projectId, connection.id);
    if (signal.aborted) return "waiting";
    setLatest(current);
    router.refresh();
    return mcpSignInStatus(current, before.current);
  });
  const start = () => {
    void flow.begin(async (signal) => {
      const connections = await loadMcpConnections(projectId);
      before.current =
        connections.find((item) => item.id === connection.id) ?? null;
      signal.throwIfAborted();
      const result = await connectHttpConnection(projectId, connection.name);
      if (!signal.aborted) setLatest(null);
      return result.authorizationUrl;
    });
  };
  const shown = latest ?? connection;
  const reason = managedConnectionReasonMessage(shown.reasonCode, shown.label);
  const verb = holdsGrant(shown) ? "Reconnect" : "Sign in";
  return (
    <Stack spacing={1} role="group" aria-label={`Sign in to ${shown.label}`}>
      {flow.status === "idle" && reason ? (
        <Alert severity="warning">{reason}</Alert>
      ) : null}
      {flow.status === "confirm" && latest?.candidate ? (
        <McpConnectionActions
          key={`${latest.id}:${String(latest.version)}`}
          projectId={projectId}
          connection={latest}
          onChange={setLatest}
          onConfirmed={onConnected ?? (() => undefined)}
          confirmOnly
        />
      ) : (
        <SignInFeedback flow={flow} onRetry={start} />
      )}
      {flow.status === "idle" ? (
        <Button
          variant="contained"
          disabled={flow.busy}
          onClick={start}
          sx={{ alignSelf: "flex-start" }}
        >
          {verb} to {shown.label}
        </Button>
      ) : null}
      {flow.status === "connected" && onConnected ? (
        <Button onClick={onConnected} sx={{ alignSelf: "flex-start" }}>
          Done
        </Button>
      ) : null}
    </Stack>
  );
}

/** The connect dialog's step for an OAuth HTTP connection: the disclosure, then sign-in. */
export function HttpOAuthConnectStep({
  projectId,
  connection,
  row,
  onBack,
  onClose,
  onConnected,
}: ConnectContext & {
  projectId: string;
  connection: ManagedConnectionContract;
}) {
  return (
    <>
      <DialogHeader title={`Connect ${row.label}`} onClose={onClose} />
      <Stack spacing={2} sx={{ p: 3 }}>
        <Alert severity="warning">{sharedAuthorityDisclosure(row.label)}</Alert>
        <HttpOAuthSignIn
          projectId={projectId}
          connection={connection}
          onConnected={onConnected}
        />
        <Button color="inherit" onClick={onBack}>
          Back
        </Button>
      </Stack>
    </>
  );
}
