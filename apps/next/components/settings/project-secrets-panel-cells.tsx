"use client";

import { Stack, Tooltip, Typography } from "@mui/material";
import type { ProjectSecretContract } from "@scarn/core/secrets/secret/contracts/project-secret-contracts";
import type { ProjectSecretUserContract } from "@scarn/api/frontend-contracts";
import {
  formatAbsoluteTime,
  formatRelativeTime,
} from "@/components/work-items/comment-presentation";

/** Table cells for `ProjectSecretsPanel`. */
export function RelativeTime({ iso }: { iso: string }) {
  return (
    <Tooltip title={formatAbsoluteTime(iso)}>
      <span>{formatRelativeTime(iso)}</span>
    </Tooltip>
  );
}

function Dash() {
  return (
    <Typography variant="body2" color="text.secondary">
      —
    </Typography>
  );
}

export function UsedBy({ users }: { users: ProjectSecretUserContract[] }) {
  if (users.length === 0) return <Dash />;
  return (
    <Stack spacing={0.25}>
      {users.map((user) => (
        <Tooltip key={user.connectionId} title={user.url}>
          <Typography variant="body2">
            {user.connectorId === null
              ? `${user.label} connection (${user.url})`
              : user.name === user.connectorId
                ? `${user.label} connection`
                : `${user.label} connection (${user.name})`}
          </Typography>
        </Tooltip>
      ))}
    </Stack>
  );
}

export function WorkerAccess({ sendToWorkers }: { sendToWorkers: boolean }) {
  return (
    <Typography
      variant="body2"
      color={sendToWorkers ? "text.primary" : "text.secondary"}
      sx={{ whiteSpace: "nowrap" }}
    >
      {sendToWorkers ? "Can be sent" : "Relay only"}
    </Typography>
  );
}

/**
 * When the value last went to a worker: relative time (exact on hover), the
 * claiming user and their machine. `nameOf` resolves the user id to a name.
 */
export function LastSent({
  lastSent,
  nameOf,
}: {
  lastSent: ProjectSecretContract["lastSent"];
  nameOf: (userId: string) => string;
}) {
  if (lastSent === null) return <Dash />;
  return (
    <Typography variant="body2" color="text.secondary">
      <RelativeTime iso={lastSent.at} /> · {nameOf(lastSent.userId)} ·{" "}
      {lastSent.machineName ?? "unknown machine"}
    </Typography>
  );
}
