"use client";

import { useCallback, useState } from "react";
import { Alert, Stack } from "@mui/material";
import type {
  DisconnectManagedConnectionResponse,
  ManagedConnectionContract,
  ProjectConnectorContract,
} from "@scarn/api/frontend-contracts";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { apiErrorStatus, parseApiError } from "@/app/_lib/api-error";
import { redirectToUrl } from "./full-page-redirect";
import {
  ConfirmCandidateCard,
  ConnectionStatusCard,
} from "./project-mcp-connection-cards";
import {
  DisconnectConnectionDialog,
  StartConnectionDialog,
  connectorMethodLabel,
} from "./project-mcp-connections-dialogs";
import type { SaveKeyInput } from "./project-mcp-key-connection";
import { ProjectMcpConnectionTools } from "./project-mcp-connection-tools";
import { MachineOverridesNote } from "./project-mcp-machine-overrides-note";

export type Flash = { severity: "success" | "info" | "error"; text: string };

export type SaveKeyHandler = (
  input: SaveKeyInput,
  handlers: {
    setSaving: (saving: boolean) => void;
    setError: (message: string | null) => void;
    onDone: () => void;
  },
) => void;

type OpenDialog =
  | { kind: "start"; mode: "connect" | "reconnect" | "change" }
  | { kind: "disconnect"; result: DisconnectManagedConnectionResponse | null };

/**
 * One managed MCP connection in project settings: its status card, its
 * pending candidate and its connect, reconnect and disconnect dialogs. Every
 * request it sends names this connection only; `onChange` hands the panel the
 * connection as the API last returned it. A key connection (its connector's
 * connection has fields) shows its method and secrets and is changed, not
 * reconnected, through the connect dialog's key fields and `onSaveKey`.
 */
export function ProjectMcpConnectionCard({
  projectId,
  connection,
  connector,
  removalUrl,
  canManage,
  canListTools,
  onChange,
  onSaveKey,
  onChangeCustomKey,
  reload,
  onFlash,
  onSettled,
}: {
  projectId: string;
  connection: ManagedConnectionContract;
  /** The catalog connector it was created from, whose options a connect asks for again. */
  connector?: ProjectConnectorContract;
  /** Where to remove Scarn's access on the service's side, from the connection's preset. */
  removalUrl: string | null;
  canManage: boolean;
  canListTools: boolean;
  onChange: (connection: ManagedConnectionContract) => void;
  /** Saves the connector's key connection; absent for a custom connection. */
  onSaveKey?: SaveKeyHandler;
  /** Opens the custom key connection dialog to change it; absent unless it is one the viewer may change. */
  onChangeCustomKey?: () => void;
  reload: () => Promise<void>;
  onFlash: (flash: Flash | null) => void;
  /** Called once a confirm, cancel or disconnect went through, to drop the callback's query string. */
  onSettled: () => void;
}) {
  const { label } = connection;
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const connectionApi = () =>
    getBrowserScarnApiClient()
      .api.projects({ projectId })
      ["mcp-connections"]({ connectionId: parseUuidV7(connection.id) });

  const reloadQuietly = useCallback(() => {
    reload().catch(() => undefined);
  }, [reload]);

  const openDialog = (next: OpenDialog) => {
    setDialogError(null);
    onFlash(null);
    setDialog(next);
  };

  const closeDialog = () => {
    if (isSaving) return;
    if (dialog?.kind === "disconnect" && dialog.result) {
      onChange(dialog.result.connection);
    }
    setDialog(null);
    setDialogError(null);
  };

  const handleStart = (
    mode: "connect" | "reconnect",
    choices: Record<string, string>,
  ) => {
    const fallback = `Couldn't start connecting to ${label}.`;
    const { preset, name } = connection;
    if (mode === "connect" && preset === null) return;
    setDialogError(null);
    setIsSaving(true);
    const request =
      mode === "connect" && preset !== null
        ? getBrowserScarnApiClient()
            .api.projects({ projectId })
            ["mcp-connections"].post(
              Object.keys(choices).length > 0
                ? { preset, name, choices }
                : { preset, name },
            )
        : connectionApi().reconnect.post();
    void request
      .then(({ data, error }) => {
        if (error) {
          setIsSaving(false);
          setDialogError(parseApiError(error, fallback));
          return;
        }
        redirectToUrl(data.authorizationUrl);
      })
      .catch(() => {
        setIsSaving(false);
        setDialogError(fallback);
      });
  };

  const handleCandidate = (action: "confirm" | "cancel") => {
    const candidate = connection.candidate;
    if (!candidate) return;
    setConfirmError(null);
    setIsSaving(true);
    const route = connectionApi().candidate;
    const request =
      action === "confirm"
        ? route.confirm.post({
            candidateId: parseUuidV7(candidate.id),
            fingerprint: candidate.fingerprint,
            expectedVersion: connection.version,
          })
        : route.cancel.post({ candidateId: parseUuidV7(candidate.id) });
    const fallback =
      action === "confirm"
        ? "Couldn't confirm the connection. Try again."
        : "Couldn't cancel the connection. Try again.";
    void request
      .then(async ({ data, error }) => {
        if (error) {
          setConfirmError(parseApiError(error, fallback));
          const status = apiErrorStatus(error);
          if (status === 404 || status === 409) {
            await reload();
          }
          return;
        }
        onChange(data);
        onFlash(
          action === "confirm"
            ? {
                severity: "success",
                text: `${label} connected. Steps in this project can now use it.`,
              }
            : {
                severity: "info",
                text: connection.account
                  ? "Cancelled. The current connection keeps working."
                  : "Cancelled. Nothing was connected.",
              },
        );
        onSettled();
      })
      .catch(() => {
        setConfirmError(fallback);
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  const handleDisconnect = () => {
    const fallback = `Couldn't disconnect ${label}. Try again.`;
    setDialogError(null);
    setIsSaving(true);
    void connectionApi()
      .delete()
      .then(({ data, error }) => {
        if (error) {
          setDialogError(parseApiError(error, fallback));
          return;
        }
        setDialog({ kind: "disconnect", result: data });
        onSettled();
      })
      .catch(() => {
        setDialogError(fallback);
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  const shown =
    connector?.connection?.id === connection.id
      ? connector.connection
      : undefined;
  const connectionChoices = shown?.optionChoices;
  const keyMethod = shown?.fields
    ? connector?.methods.find((method) => method.id === shown.method)
    : undefined;
  const servesKey =
    connection.state === "ready" || connection.state === "reconnect_required";
  const customKey = connection.preset === null ? connection.key : null;
  const keyDetails =
    servesKey && customKey
      ? {
          methodLabel: `a key sent to ${connection.resource}`,
          secrets: Object.entries(customKey.fields).map(
            ([field, reference]) => ({ field, secret: reference.project }),
          ),
        }
      : servesKey && shown?.fields && connector
        ? {
            methodLabel: keyMethod
              ? connectorMethodLabel(keyMethod, connector.label)
              : shown.method,
            secrets: Object.entries(shown.fields).map(([field, reference]) => ({
              field:
                keyMethod?.fields.find((each) => each.name === field)?.label ??
                field,
              secret: reference.project,
            })),
          }
        : null;
  const offersKeys =
    onSaveKey !== undefined &&
    (connector?.methods.some((method) => method.type === "apiKey") ?? false);
  const dialogConnector = (mode: "connect" | "reconnect" | "change") => {
    if (!connector) return undefined;
    if (mode === "change" || (mode === "connect" && offersKeys)) {
      return connector;
    }
    return mode === "connect" && connector.options.length
      ? { ...connector, methods: [] }
      : undefined;
  };
  const candidate = connection.candidate;
  const isServing =
    connection.state === "ready" ||
    connection.state === "ready_with_pending_reconnect";

  return (
    <Stack spacing={2}>
      <ConnectionStatusCard
        connection={connection}
        removalUrl={removalUrl}
        canManage={canManage}
        keyDetails={keyDetails}
        tools={
          <>
            <MachineOverridesNote
              label={label}
              count={connector?.machineOverrides ?? 0}
            />
            {isServing && canListTools ? (
              <ProjectMcpConnectionTools
                key={`${connection.id}:${String(connection.generation)}`}
                projectId={projectId}
                connectionId={connection.id}
                label={label}
                onNotReady={reloadQuietly}
              />
            ) : null}
          </>
        }
        onConnect={
          connection.preset === null
            ? null
            : () => {
                openDialog({ kind: "start", mode: "connect" });
              }
        }
        onReconnect={
          customKey
            ? (onChangeCustomKey ?? null)
            : () => {
                openDialog({
                  kind: "start",
                  mode: keyDetails && offersKeys ? "change" : "reconnect",
                });
              }
        }
        onDisconnect={() => {
          openDialog({ kind: "disconnect", result: null });
        }}
      />

      {candidate ? (
        canManage ? (
          <ConfirmCandidateCard
            projectId={projectId}
            connection={connection}
            candidate={candidate}
            isSaving={isSaving}
            errorMessage={confirmError}
            onConfirm={() => {
              handleCandidate("confirm");
            }}
            onCancel={() => {
              handleCandidate("cancel");
            }}
          />
        ) : (
          <Alert severity="info">
            A new {label} connection is waiting for a project admin to confirm
            it.
          </Alert>
        )
      ) : null}

      {dialog?.kind === "start" ? (
        <StartConnectionDialog
          label={label}
          kind={dialog.mode}
          projectId={projectId}
          connector={dialogConnector(dialog.mode)}
          initialChoices={connectionChoices}
          initialMethodId={shown?.method}
          initialFields={shown?.fields}
          isSaving={isSaving}
          errorMessage={dialogError}
          onClose={closeDialog}
          onConfirm={(choices) => {
            handleStart(
              dialog.mode === "reconnect" ? "reconnect" : "connect",
              dialog.mode === "reconnect" ? {} : choices,
            );
          }}
          onSaveKey={
            onSaveKey
              ? (input) => {
                  onSaveKey(input, {
                    setSaving: setIsSaving,
                    setError: setDialogError,
                    onDone: () => {
                      setDialog(null);
                    },
                  });
                }
              : undefined
          }
        />
      ) : null}
      {dialog?.kind === "disconnect" ? (
        <DisconnectConnectionDialog
          projectId={projectId}
          connection={connection}
          result={dialog.result}
          isSaving={isSaving}
          errorMessage={dialogError}
          onClose={closeDialog}
          onConfirm={handleDisconnect}
        />
      ) : null}
    </Stack>
  );
}
