"use client";

import { useState } from "react";
import { Alert } from "@mui/material";
import type { ProjectSecretContract } from "@scarn/core/secrets/secret/contracts/project-secret-contracts";
import type { ProjectSecretUserContract } from "@scarn/api/frontend-contracts";
import {
  SecretFormDialog,
  SendToWorkersField,
  type DialogStateProps,
} from "./project-secrets-panel-dialogs";

function RelayNote({ usedBy }: { usedBy: ProjectSecretUserContract[] }) {
  if (usedBy.length === 0) return null;
  const labels = usedBy.map((user) => user.label).join(", ");
  return (
    <Alert severity="info">
      The {labels} {usedBy.length === 1 ? "connection" : "connections"} already{" "}
      {usedBy.length === 1 ? "uses" : "use"} this secret through the relay. It
      doesn&apos;t need to be sent to workers.
    </Alert>
  );
}

export function ChangeWorkerAccessDialog({
  secret,
  usedBy = [],
  onConfirm,
  ...props
}: DialogStateProps & {
  secret: ProjectSecretContract;
  usedBy?: ProjectSecretUserContract[];
  onConfirm: (sendToWorkers: boolean) => void;
}) {
  const [sendToWorkers, setSendToWorkers] = useState(secret.sendToWorkers);

  return (
    <SecretFormDialog
      {...props}
      title={`Change worker access for ${secret.name}`}
      submitLabel="Save"
      canSubmit={sendToWorkers !== secret.sendToWorkers}
      onSubmit={() => {
        onConfirm(sendToWorkers);
      }}
    >
      <RelayNote usedBy={usedBy} />
      <SendToWorkersField checked={sendToWorkers} onChange={setSendToWorkers} />
    </SecretFormDialog>
  );
}
