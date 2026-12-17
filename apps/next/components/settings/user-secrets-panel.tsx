"use client";

import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  CardContent,
  IconButton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import DriveFileRenameOutlineIcon from "@mui/icons-material/DriveFileRenameOutline";
import type {
  SecretContract,
  UserSecretContract,
} from "@scarn/core/secrets/secret/contracts/secret-contracts";
import { parseUuidV7 } from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { apiErrorStatus, parseApiError } from "@/app/_lib/api-error";
import {
  formatAbsoluteTime,
  formatRelativeTime,
} from "@/components/work-items/comment-presentation";
import {
  AddUserSecretDialog,
  DeleteUserSecretDialog,
  RenameUserSecretDialog,
} from "./user-secrets-panel-dialogs";

type OpenDialog =
  { kind: "add" } | { kind: "rename" | "delete"; secret: UserSecretContract };

type ListState =
  | { status: "loading" }
  | { status: "loaded" }
  | { status: "failed"; message: string };

const GONE_MESSAGE = "That secret no longer exists. It may have been deleted.";

const isUserSecret = (secret: SecretContract): secret is UserSecretContract =>
  secret.kind === "user_secret";

function RelativeTime({ iso }: { iso: string }) {
  return (
    <Tooltip title={formatAbsoluteTime(iso)}>
      <span>{formatRelativeTime(iso)}</span>
    </Tooltip>
  );
}

/**
 * Account → Secrets "Secrets": named values the signed-in user saves for
 * themselves, for their own connections to point at. Values are write-only —
 * the table only ever shows the last four characters.
 */
export function UserSecretsPanel() {
  const [secrets, setSecrets] = useState<UserSecretContract[]>([]);
  const [listState, setListState] = useState<ListState>({ status: "loading" });
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const fail = (message: string) => {
      if (!cancelled) setListState({ status: "failed", message });
    };
    void getBrowserScarnApiClient()
      .api.me.secrets.get({ query: { kind: "user_secret" } })
      .then(({ data, error }) => {
        if (error) {
          fail(parseApiError(error, "Couldn't load your secrets."));
          return;
        }
        if (cancelled) return;
        setSecrets(data.filter(isUserSecret));
        setListState({ status: "loaded" });
      })
      .catch(() => {
        fail("Couldn't load your secrets.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const open = (next: OpenDialog) => {
    setDialogError(null);
    setSuccessMessage(null);
    setDialog(next);
  };

  const close = () => {
    if (isSaving) return;
    setDialog(null);
    setDialogError(null);
  };

  /**
   * Runs one write, keeping the dialog open with the API's message on
   * failure. A 404 means it was deleted elsewhere, so it leaves the table.
   */
  const run = <T,>(
    request: () => Promise<{ data: T | null; error: unknown }>,
    fallback: string,
    onSuccess: (data: T) => void,
    targetId?: string,
  ) => {
    setDialogError(null);
    setIsSaving(true);
    void request()
      .then(({ data, error }) => {
        if (error || data === null) {
          if (targetId && apiErrorStatus(error) === 404) {
            setSecrets((current) =>
              current.filter((secret) => secret.id !== targetId),
            );
            setDialogError(GONE_MESSAGE);
            return;
          }
          setDialogError(parseApiError(error, fallback));
          return;
        }
        onSuccess(data);
        setDialog(null);
      })
      .catch(() => {
        setDialogError(fallback);
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  const handleAdd = (body: { name: string; value: string }) => {
    run(
      () =>
        getBrowserScarnApiClient().api.me.secrets.post({
          kind: "user_secret",
          ...body,
        }),
      "Couldn't save that secret. Try again.",
      (created) => {
        if (!isUserSecret(created)) return;
        setSecrets((current) => [created, ...current]);
        setListState({ status: "loaded" });
        setSuccessMessage(`Saved ${created.name}.`);
      },
    );
  };

  const handleRename = (target: UserSecretContract, name: string) => {
    run(
      () =>
        getBrowserScarnApiClient()
          .api.me.secrets({ secretId: parseUuidV7(target.id) })
          .patch({ name }),
      "Couldn't rename that secret. Try again.",
      (updated) => {
        if (!isUserSecret(updated)) return;
        setSecrets((current) =>
          current.map((secret) =>
            secret.id === updated.id ? updated : secret,
          ),
        );
        setSuccessMessage(`Renamed ${target.name} to ${updated.name}.`);
      },
      target.id,
    );
  };

  const handleDelete = (target: UserSecretContract) => {
    run(
      () =>
        getBrowserScarnApiClient()
          .api.me.secrets({ secretId: parseUuidV7(target.id) })
          .delete(),
      "Couldn't delete that secret. Try again.",
      () => {
        setSecrets((current) =>
          current.filter((secret) => secret.id !== target.id),
        );
        setSuccessMessage(`Deleted ${target.name}.`);
      },
      target.id,
    );
  };

  return (
    <Stack spacing={2}>
      <Stack
        direction="row"
        spacing={2}
        justifyContent="space-between"
        alignItems="center"
      >
        <Typography variant="h6">Secrets</Typography>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={() => {
            open({ kind: "add" });
          }}
        >
          Add secret
        </Button>
      </Stack>
      <Typography variant="body2" color="text.secondary">
        Named values only you can use, such as API keys for your own
        connections. Values are encrypted and can&apos;t be viewed again after
        you save them.
      </Typography>
      {successMessage ? (
        <Alert severity="success">{successMessage}</Alert>
      ) : null}
      {listState.status === "failed" ? (
        <Alert severity="error">{listState.message}</Alert>
      ) : null}
      {listState.status === "loaded" && secrets.length === 0 ? (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="body2">No secrets yet.</Typography>
          </CardContent>
        </Card>
      ) : null}
      {secrets.length > 0 ? (
        <TableContainer component={Card} variant="outlined">
          <Table size="small" aria-label="Your secrets">
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Value</TableCell>
                <TableCell>Created</TableCell>
                <TableCell>Last used</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {secrets.map((secret) => (
                <TableRow key={secret.id} aria-label={`Secret ${secret.name}`}>
                  <TableCell>
                    <Typography variant="body2" fontFamily="monospace">
                      {secret.name}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      fontFamily="monospace"
                    >
                      ••••{secret.lastFour}
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      <RelativeTime iso={secret.createdAt} />
                    </Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      {secret.lastUsedAt ? (
                        <RelativeTime iso={secret.lastUsedAt} />
                      ) : (
                        "Never"
                      )}
                    </Typography>
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    <Tooltip title="Rename">
                      <IconButton
                        size="small"
                        aria-label={`Rename ${secret.name}`}
                        onClick={() => {
                          open({ kind: "rename", secret });
                        }}
                      >
                        <DriveFileRenameOutlineIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title="Delete">
                      <IconButton
                        size="small"
                        color="error"
                        aria-label={`Delete ${secret.name}`}
                        onClick={() => {
                          open({ kind: "delete", secret });
                        }}
                      >
                        <DeleteIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}

      {dialog?.kind === "add" ? (
        <AddUserSecretDialog
          isSaving={isSaving}
          errorMessage={dialogError}
          onClose={close}
          onConfirm={handleAdd}
        />
      ) : null}
      {dialog?.kind === "rename" ? (
        <RenameUserSecretDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          isSaving={isSaving}
          errorMessage={dialogError}
          onClose={close}
          onConfirm={(name) => {
            handleRename(dialog.secret, name);
          }}
        />
      ) : null}
      {dialog?.kind === "delete" ? (
        <DeleteUserSecretDialog
          key={dialog.secret.id}
          secret={dialog.secret}
          isSaving={isSaving}
          errorMessage={dialogError}
          onClose={close}
          onConfirm={() => {
            handleDelete(dialog.secret);
          }}
        />
      ) : null}
    </Stack>
  );
}
