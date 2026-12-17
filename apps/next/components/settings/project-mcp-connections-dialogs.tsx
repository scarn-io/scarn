"use client";

import { useState } from "react";
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Link,
  Stack,
} from "@mui/material";
import type {
  DisconnectManagedConnectionResponse,
  ManagedConnectionContract,
  ProjectConnectorContract,
  ProjectConnectorMethodContract,
} from "@scarn/api/frontend-contracts";
import { ProjectMcpConnectionUsage } from "./project-mcp-connection-usage";
import {
  ConnectorChoiceFields,
  defaultChoices,
} from "./project-mcp-connector-choices";
import {
  KeyConnectionFields,
  keyFieldDraftsComplete,
  keyFieldDraftsFor,
  useProjectSecretNames,
  type KeyConnectionFieldsShown,
  type KeyFieldDrafts,
  type SaveKeyInput,
} from "./project-mcp-key-connection";
import {
  revocationMessage,
  sharedAuthorityDisclosure,
} from "./project-mcp-connection-messages";

export {
  connectorMethodLabel,
  connectorMethodUnavailableText,
} from "./project-mcp-connector-choices";

type DialogStateProps = {
  isSaving: boolean;
  errorMessage: string | null;
  onClose: () => void;
};

/** Where to remove Scarn's access on service `label`'s side. */
export function ProviderRemovalLink({
  href,
  label,
}: {
  href: string;
  label: string;
}) {
  return (
    <>
      To make sure Scarn no longer has access, remove it in{" "}
      <Link href={href} target="_blank" rel="noreferrer">
        {label}&apos;s connections settings
      </Link>
      .
    </>
  );
}

const isStartable = (method: ProjectConnectorMethodContract | undefined) =>
  method !== undefined && method.type === "oauth" && method.available;

const isKeyMethod = (method: ProjectConnectorMethodContract | undefined) =>
  method !== undefined && method.type === "apiKey" && method.available;

/**
 * Connect, reconnect or change connection `label`: the shared-authority
 * disclosure comes before the person leaves for the service (decision 4).
 * Continuing starts the attempt and leaves the page, so the button stays busy
 * until the browser navigates.
 *
 * Connecting a catalog `connector` first shows its options (preset to their
 * defaults) and its sign-in methods (the first available one selected, or
 * `initialMethodId`). An available `oauth` method continues to the service
 * and `onConfirm` gets the chosen option values. An `apiKey` method (when
 * `onSaveKey` is given) shows its fields, each from a project secret or a
 * pasted value saved as a new secret (decision 10), prefilled from
 * `initialFields`; saving hands them to `onSaveKey`. A connector with no
 * methods listed shows only its options.
 */
export function StartConnectionDialog({
  label,
  kind,
  projectId,
  connector,
  initialChoices,
  initialMethodId,
  initialFields,
  isSaving,
  errorMessage,
  onClose,
  onConfirm,
  onSaveKey,
}: DialogStateProps & {
  label: string;
  kind: "connect" | "reconnect" | "change";
  projectId?: string;
  connector?: ProjectConnectorContract;
  /** Option values to start from instead of the defaults (a connection's earlier choices). */
  initialChoices?: Record<string, string>;
  /** The method to select first (a key connection's current method). */
  initialMethodId?: string;
  /** The secrets a key connection's fields read now. */
  initialFields?: KeyConnectionFieldsShown | null;
  onConfirm: (choices: Record<string, string>) => void;
  onSaveKey?: (input: SaveKeyInput) => void;
}) {
  const [choices, setChoices] = useState(() => ({
    ...defaultChoices(connector?.options ?? []),
    ...initialChoices,
  }));
  const [methodId, setMethodId] = useState(
    () =>
      (
        connector?.methods.find(
          (method) => method.id === initialMethodId && method.available,
        ) ??
        connector?.methods.find((method) => method.available) ??
        connector?.methods[0]
      )?.id ?? "",
  );
  const method = connector?.methods.find(
    (candidate) => candidate.id === methodId,
  );
  const [drafts, setDrafts] = useState<KeyFieldDrafts>(() =>
    keyFieldDraftsFor(method, initialFields),
  );
  const offersKeys =
    onSaveKey !== undefined &&
    projectId !== undefined &&
    (connector?.methods.some(isKeyMethod) ?? false);
  const secretNames = useProjectSecretNames(projectId ?? "", offersKeys);
  const isKey = offersKeys && isKeyMethod(method);
  const canContinue = isKey
    ? secretNames.names !== null &&
      keyFieldDraftsComplete(drafts, secretNames.names)
    : connector === undefined ||
      connector.methods.length === 0 ||
      isStartable(method);
  const title =
    kind === "connect"
      ? `Connect ${label}`
      : kind === "change"
        ? `Change the ${label} connection`
        : `Reconnect ${label}`;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {errorMessage ? <Alert severity="error">{errorMessage}</Alert> : null}
          {connector ? (
            <ConnectorChoiceFields
              connector={connector}
              choices={choices}
              onChoicesChange={setChoices}
              methodId={methodId}
              onMethodChange={(next) => {
                setMethodId(next);
                setDrafts(
                  keyFieldDraftsFor(
                    connector.methods.find((each) => each.id === next),
                    next === initialMethodId ? initialFields : null,
                  ),
                );
              }}
              disabled={isSaving}
            />
          ) : null}
          {isKey && method ? (
            <>
              <KeyConnectionFields
                method={method}
                drafts={drafts}
                secretNames={secretNames.names}
                disabled={isSaving}
                onChange={setDrafts}
              />
              <Alert severity="warning">
                Anyone who can run steps in this project will be able to act in{" "}
                {label} with this key.
              </Alert>
            </>
          ) : canContinue ? (
            <>
              <Alert severity="warning">
                {sharedAuthorityDisclosure(label)}
              </Alert>
              <DialogContentText>
                You&apos;ll go to {label} to choose the account and what to
                share. When you come back, you&apos;ll see which account and
                permissions {label} granted and can confirm or cancel.
              </DialogContentText>
            </>
          ) : (
            <DialogContentText>
              {label} can&apos;t be connected from here yet.
            </DialogContentText>
          )}
          {kind === "reconnect" ? (
            <DialogContentText>
              The current connection keeps working until you confirm the new
              one.
            </DialogContentText>
          ) : null}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={isSaving}>
          Cancel
        </Button>
        <Button
          variant="contained"
          loading={isSaving}
          disabled={!canContinue}
          onClick={() => {
            if (isKey) {
              onSaveKey({
                methodId,
                choices,
                drafts,
                onSecretCreated: (field, name) => {
                  setDrafts((current) => ({
                    ...current,
                    [field]: { source: "existing", secretName: name },
                  }));
                  secretNames.add(name);
                },
              });
              return;
            }
            onConfirm(choices);
          }}
        >
          {isKey ? "Save connection" : `Continue to ${label}`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function DisconnectOutcome({
  label,
  result,
}: {
  label: string;
  result: DisconnectManagedConnectionResponse;
}) {
  const outcome = result.revocation
    ? revocationMessage(result.revocation, label)
    : null;
  return (
    <Stack spacing={2} sx={{ pt: 1 }}>
      <Alert severity="success">
        Disconnected. Steps in this project can no longer act in {label} through
        this connection.
      </Alert>
      {outcome ? (
        <Alert severity={outcome.severity}>{outcome.text}</Alert>
      ) : (
        <DialogContentText>
          Nothing had been connected yet, so there was nothing to revoke at{" "}
          {label}.
        </DialogContentText>
      )}
      {result.providerRemovalUrl ? (
        <DialogContentText>
          <ProviderRemovalLink href={result.providerRemovalUrl} label={label} />
        </DialogContentText>
      ) : null}
    </Stack>
  );
}

/**
 * Disconnect `connection` asks first, then stays open to report what the
 * service said about the revocation request and, when its preset names one,
 * where to remove the connection on the service's side (decision 6). It
 * never claims the tokens are gone at the service.
 */
export function DisconnectConnectionDialog({
  projectId,
  connection,
  result,
  isSaving,
  errorMessage,
  onClose,
  onConfirm,
}: DialogStateProps & {
  projectId: string;
  connection: ManagedConnectionContract;
  result: DisconnectManagedConnectionResponse | null;
  onConfirm: () => void;
}) {
  const { label } = connection;
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        {result ? `${label} disconnected` : `Disconnect ${label}?`}
      </DialogTitle>
      <DialogContent>
        {result ? (
          <DisconnectOutcome label={label} result={result} />
        ) : (
          <Stack spacing={2} sx={{ pt: 1 }}>
            {errorMessage ? (
              <Alert severity="error">{errorMessage}</Alert>
            ) : null}
            <DialogContentText>
              Scarn deletes this connection&apos;s credentials right away and
              asks {label} once to revoke its access. Steps that use this
              connection stop working until someone connects again.
            </DialogContentText>
            <ProjectMcpConnectionUsage
              key={`${connection.id}:${String(connection.version)}`}
              projectId={projectId}
              connectionId={connection.id}
            />
          </Stack>
        )}
      </DialogContent>
      <DialogActions>
        {result ? (
          <Button variant="contained" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={isSaving}>
              Cancel
            </Button>
            <Button
              variant="contained"
              color="error"
              loading={isSaving}
              onClick={onConfirm}
            >
              Disconnect
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
