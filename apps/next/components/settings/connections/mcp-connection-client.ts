import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { parseApiError } from "@/app/_lib/api-error";
import type { SignInStatus } from "./use-new-tab-sign-in";

type PresetSignInInput = {
  preset: string;
  name?: string;
  choices?: Record<string, string>;
};

export const mcpCollection = (projectId: string) =>
  getBrowserScarnApiClient().api.projects({ projectId })["mcp-connections"];

export const mcpConnection = (projectId: string, connectionId: string) =>
  mcpCollection(projectId)({ connectionId: parseUuidV7(connectionId) });

export async function loadMcpConnections(projectId: string) {
  const { data, error } = await mcpCollection(projectId).get();
  if (error)
    throw new Error(parseApiError(error, "Couldn't reload the connection."));
  return data;
}

export async function loadMcpConnection(
  projectId: string,
  connectionId: string,
) {
  const connections = await loadMcpConnections(projectId);
  return (
    connections.find((connection) => connection.id === connectionId) ?? null
  );
}

export async function startMcpSignIn(
  projectId: string,
  input: PresetSignInInput | { connectionId: string },
) {
  const { data, error } =
    "connectionId" in input
      ? await mcpConnection(projectId, input.connectionId).reconnect.post()
      : await mcpCollection(projectId).post(input);
  if (error)
    throw new Error(
      parseApiError(error, "Couldn't start connecting. Try again."),
    );
  return data;
}

/** The API exposes no attempt id; compare the started id and candidate/grant revision. */
export function mcpSignInStatus(
  current: ManagedConnectionContract | null,
  before: ManagedConnectionContract | null,
): SignInStatus {
  if (!current) return "failed";
  if (
    current.candidate &&
    (current.candidate.id !== before?.candidate?.id ||
      current.candidate.fingerprint !== before.candidate.fingerprint)
  )
    return "confirm";
  if (
    current.state === "connecting" ||
    current.state === "ready_with_pending_reconnect"
  )
    return "waiting";
  if (current.reasonCode) return "failed";
  if (
    current.state === "ready" &&
    (!before ||
      current.id !== before.id ||
      (!before.account && current.version > before.version))
  )
    return "connected";
  if (current.state === "ready" || current.state === "awaiting_confirmation")
    return "waiting";
  return "failed";
}
