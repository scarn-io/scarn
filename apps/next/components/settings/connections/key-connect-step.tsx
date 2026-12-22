"use client";

import { useState } from "react";
import { Alert, Button, Stack } from "@mui/material";
import { useRouter } from "next/navigation";
import type { ManagedConnectionContract } from "@scarn/api/frontend-contracts";
import {
  KeyConnectionFields,
  keyFieldDraftsComplete,
  keyFieldDraftsFor,
  saveKeyConnection,
  useProjectSecretNames,
} from "../project-mcp-key-connection";
import {
  ConnectorChoiceFields,
  defaultChoices,
} from "../project-mcp-connector-choices";
import { CustomKeyConnectionBody } from "../project-mcp-custom-key-connection";
import type { ConnectContext } from "./connection-dialog";
import { DialogHeader } from "./dialog-chrome";

/** Mount by connector, method and account so drafts never cross connections. */
export function KeyConnectStep({
  projectId,
  row,
  capability,
  method: selected,
  connection,
  onBack,
  onClose,
  onConnected,
}: ConnectContext & {
  projectId: string;
  connection?: ManagedConnectionContract;
}) {
  const router = useRouter();
  const connector = capability.connector;
  const method = connector?.methods.find(
    (candidate) => candidate.id === selected.id && candidate.type === "apiKey",
  );
  const available = selected.type === "apiKey" && method?.available === true;
  const secrets = useProjectSecretNames(projectId, available);
  const savedKey = connection ? connection.key : connector?.connection;
  const [drafts, setDrafts] = useState(() =>
    keyFieldDraftsFor(
      method,
      savedKey?.method === selected.id ? savedKey.fields : undefined,
    ),
  );
  const [choices, setChoices] = useState(() => ({
    ...defaultChoices(connector?.options ?? []),
    ...connector?.connection?.optionChoices,
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canSave =
    available &&
    secrets.names !== null &&
    keyFieldDraftsComplete(drafts, secrets.names) &&
    (connector?.options.every((option) =>
      Object.hasOwn(option.choices, choices[option.name] ?? ""),
    ) ??
      false);
  const save = async () => {
    if (!canSave || saving || !connector) return;
    setSaving(true);
    setError(null);
    try {
      const result = await saveKeyConnection(projectId, connector, {
        methodId: method.id,
        choices,
        drafts,
        onSecretCreated: (field, secretName) => {
          setDrafts((current) => ({
            ...current,
            [field]: { source: "existing", secretName },
          }));
          secrets.add(secretName);
        },
      });
      if (!result.ok) {
        setError(result.message);
        return;
      }
      router.refresh();
      onConnected();
    } catch {
      setError("Couldn't save the connection. Try again.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <DialogHeader title={`Connect ${row.label}`} onClose={onClose} />
      <Stack spacing={2} sx={{ p: 3 }}>
        {error ? <Alert severity="error">{error}</Alert> : null}
        {available && connector ? (
          <>
            <ConnectorChoiceFields
              connector={{ ...connector, methods: [] }}
              choices={choices}
              onChoicesChange={setChoices}
              methodId={method.id}
              onMethodChange={() => undefined}
              disabled={saving}
            />
            <KeyConnectionFields
              method={method}
              drafts={drafts}
              secretNames={secrets.names}
              disabled={saving}
              onChange={setDrafts}
            />
            <Alert severity="warning">
              {selected.warning
                ? selected.warning
                : `Anyone who can run steps in this project will be able to act in ${row.label} with this key.`}
            </Alert>
          </>
        ) : (
          <Alert severity="info">
            {method?.unavailableMessage ?? "This key method is not available."}
          </Alert>
        )}
        <Button
          variant="contained"
          loading={saving}
          disabled={!canSave}
          onClick={() => void save()}
        >
          Save connection
        </Button>
        <Button disabled={saving} onClick={onBack}>
          Back
        </Button>
      </Stack>
    </>
  );
}

/** Header-only body for the existing ConnectionDialog, never another dialog. */
export function CustomKeyConnectStep({
  projectId,
  onClose,
  onConnected,
}: {
  projectId: string;
  onClose: () => void;
  onConnected: () => void;
}) {
  const router = useRouter();
  return (
    <CustomKeyConnectionBody
      projectId={projectId}
      onClose={onClose}
      onSaved={() => {
        router.refresh();
        onConnected();
      }}
    />
  );
}
