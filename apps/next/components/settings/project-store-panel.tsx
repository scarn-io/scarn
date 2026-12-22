"use client";

import { useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Alert,
  Button,
  Card,
  CardContent,
  IconButton,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import DeleteIcon from "@mui/icons-material/Delete";
import EditOutlinedIcon from "@mui/icons-material/EditOutlined";
import VisibilityOutlinedIcon from "@mui/icons-material/VisibilityOutlined";
import type {
  AnyJsonValue,
  StoreEntryContract,
  StoreNamespaceSummaryContract,
} from "@scarn/api/frontend-contracts";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import {
  apiErrorCode,
  apiErrorStatus,
  parseApiError,
} from "@/app/_lib/api-error";
import { useHasProjectPermission } from "@/components/project-route-context";
import {
  formatAbsoluteTime,
  formatRelativeTime,
} from "@/components/work-items/comment-presentation";
import {
  DeleteStoreEntryDialog,
  StoreEntryDialog,
} from "./project-store-panel-dialogs";
import {
  STORE_VERSION_CONFLICT,
  storeWriteErrorMessage,
} from "./project-store-messages";
import { formatBytes, formatCount } from "./usage-metric";

type OpenDialog = {
  kind: "view" | "delete";
  entry: StoreEntryContract;
};

type Writers = Record<string, string | null>;

const GONE_MESSAGE =
  "That entry no longer exists. Someone may have deleted it.";
const PREVIEW_LENGTH = 80;

const previewOf = (value: AnyJsonValue): string => {
  const text = JSON.stringify(value);
  return text.length > PREVIEW_LENGTH
    ? `${text.slice(0, PREVIEW_LENGTH - 1)}…`
    : text;
};

/** Who last wrote an entry: a member's username, or a code step's Task run. */
export const storeWriterLabel = (
  entry: StoreEntryContract,
  writers: Writers,
): string => {
  if (entry.updatedByTaskRunId !== null) return "a Task run";
  if (entry.updatedByUserId !== null) {
    return writers[entry.updatedByUserId] ?? "a former member";
  }
  return "unknown";
};

function EmptyStore() {
  return (
    <Card variant="outlined">
      <CardContent>
        <Stack spacing={1}>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            Nothing stored yet
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Code steps keep small JSON values between runs with{" "}
            <code>ctx.store</code>, like the last item they processed. What they
            save shows up here, grouped by namespace.
          </Typography>
        </Stack>
      </CardContent>
    </Card>
  );
}

/**
 * Project settings "Store": one namespace's entries at a time, picked in the
 * toolbar and kept in the URL as `?namespace=`. Anyone with `store:read`
 * can open an entry to see its value; with `store:write` they can edit its
 * JSON or delete it. Both send the version shown as `ifVersion`, so a change
 * someone else made first is reported, not overwritten.
 */
export function ProjectStorePanel({
  projectId,
  namespaces,
  namespace,
  initialEntries,
  initialNextAfter,
  writers,
}: {
  projectId: string;
  namespaces: StoreNamespaceSummaryContract[];
  namespace: string | null;
  initialEntries: StoreEntryContract[];
  initialNextAfter: string | null;
  writers: Writers;
}) {
  const canWrite = useHasProjectPermission("store:write");
  const router = useRouter();
  const pathname = usePathname();
  const [entries, setEntries] = useState(initialEntries);
  const [nextAfter, setNextAfter] = useState(initialNextAfter);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  if (namespaces.length === 0 || namespace === null) return <EmptyStore />;

  const storeApi = () =>
    getBrowserScarnApiClient().api.projects({ projectId }).store;

  const entryApi = (entry: StoreEntryContract) =>
    storeApi()({ namespace: entry.namespace })({ key: entry.key });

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

  const replaceEntry = (updated: StoreEntryContract) => {
    setEntries((current) =>
      current.map((entry) => (entry.key === updated.key ? updated : entry)),
    );
  };

  const removeEntry = (key: string) => {
    setEntries((current) => current.filter((entry) => entry.key !== key));
  };

  /**
   * After a version conflict, fetch the entry's latest version so the table
   * and the reopened dialog show what is stored now.
   */
  const refetch = async (entry: StoreEntryContract) => {
    const { data, error } = await entryApi(entry).get();
    if (data) {
      replaceEntry(data);
      setDialog((current) =>
        current?.entry.key === data.key ? { ...current, entry: data } : current,
      );
      return;
    }
    if (apiErrorStatus(error) === 404) {
      removeEntry(entry.key);
      setDialog(null);
      setSuccessMessage(null);
      setListError(GONE_MESSAGE);
    }
  };

  const run = <T,>(
    entry: StoreEntryContract,
    request: () => Promise<{ data: T | null; error: unknown }>,
    fallback: string,
    onSuccess: (data: T) => void,
  ) => {
    setDialogError(null);
    setIsSaving(true);
    void request()
      .then(async ({ data, error }) => {
        if (error || data === null) {
          setDialogError(storeWriteErrorMessage(error, fallback));
          if (apiErrorCode(error) === STORE_VERSION_CONFLICT) {
            await refetch(entry);
          }
          return;
        }
        onSuccess(data);
        setDialog(null);
        router.refresh();
      })
      .catch(() => {
        setDialogError(fallback);
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  const handleSave = (entry: StoreEntryContract, value: AnyJsonValue) => {
    run(
      entry,
      () => entryApi(entry).put({ value, ifVersion: entry.version }),
      "Couldn't save that value. Try again.",
      (updated) => {
        replaceEntry(updated);
        setSuccessMessage(
          `Saved ${updated.key} (version ${String(updated.version)}).`,
        );
      },
    );
  };

  const handleDelete = (entry: StoreEntryContract) => {
    run(
      entry,
      () =>
        entryApi(entry).delete(undefined, {
          query: { ifVersion: entry.version },
        }),
      "Couldn't delete that entry. Try again.",
      () => {
        removeEntry(entry.key);
        setSuccessMessage(`Deleted ${entry.key}.`);
      },
    );
  };

  const loadMore = () => {
    if (nextAfter === null) return;
    setListError(null);
    setIsLoadingMore(true);
    void storeApi()
      .get({ query: { namespace, after: nextAfter } })
      .then(({ data, error }) => {
        if (error) {
          setListError(parseApiError(error, "Couldn't load more entries."));
          return;
        }
        setEntries((current) => [...current, ...data.items]);
        setNextAfter(data.nextAfter);
      })
      .catch(() => {
        setListError("Couldn't load more entries.");
      })
      .finally(() => {
        setIsLoadingMore(false);
      });
  };

  const selectNamespace = (next: string) => {
    router.push(`${pathname}?${new URLSearchParams({ namespace: next })}`);
  };

  const writerOf = (entry: StoreEntryContract) =>
    storeWriterLabel(entry, writers);

  return (
    <Stack spacing={2}>
      {successMessage ? (
        <Alert severity="success">{successMessage}</Alert>
      ) : null}
      {listError ? <Alert severity="warning">{listError}</Alert> : null}

      <Stack
        direction="row"
        spacing={2}
        useFlexGap
        flexWrap="wrap"
        alignItems="center"
      >
        <TextField
          select
          size="small"
          label="Namespace"
          value={namespace}
          onChange={(event) => {
            selectNamespace(event.target.value);
          }}
          sx={{ minWidth: 240 }}
        >
          {namespaces.map((summary) => (
            <MenuItem key={summary.namespace} value={summary.namespace}>
              {summary.namespace} ({formatCount(summary.entries)})
            </MenuItem>
          ))}
        </TextField>
        {canWrite ? null : (
          <Typography variant="body2" color="text.secondary">
            You can view entries. Editing and deleting need permission to write
            to the store.
          </Typography>
        )}
      </Stack>

      {entries.length === 0 ? (
        <Card variant="outlined">
          <CardContent>
            <Typography variant="body2">
              No entries left in this namespace.
            </Typography>
          </CardContent>
        </Card>
      ) : (
        <TableContainer component={Card} variant="outlined">
          <Table size="small" aria-label={`Store entries in ${namespace}`}>
            <TableHead>
              <TableRow>
                <TableCell>Key</TableCell>
                <TableCell>Value</TableCell>
                <TableCell align="right">Version</TableCell>
                <TableCell>Updated</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.key} aria-label={`Entry ${entry.key}`}>
                  <TableCell sx={{ maxWidth: 220, wordBreak: "break-all" }}>
                    <Typography variant="body2" fontFamily="monospace">
                      {entry.key}
                    </Typography>
                  </TableCell>
                  <TableCell sx={{ maxWidth: 280 }}>
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      fontFamily="monospace"
                      noWrap
                    >
                      {previewOf(entry.value)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {formatBytes(entry.sizeBytes)}
                      {entry.expiresAt === null
                        ? ""
                        : `, expires ${formatRelativeTime(entry.expiresAt)}`}
                    </Typography>
                  </TableCell>
                  <TableCell align="right">{entry.version}</TableCell>
                  <TableCell>
                    <Typography variant="body2" color="text.secondary">
                      {writerOf(entry)},{" "}
                      <Tooltip title={formatAbsoluteTime(entry.updatedAt)}>
                        <span>{formatRelativeTime(entry.updatedAt)}</span>
                      </Tooltip>
                    </Typography>
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: "nowrap" }}>
                    <Tooltip title={canWrite ? "View or edit" : "View"}>
                      <IconButton
                        size="small"
                        aria-label={`${canWrite ? "Edit" : "View"} ${entry.key}`}
                        onClick={() => {
                          open({ kind: "view", entry });
                        }}
                      >
                        {canWrite ? (
                          <EditOutlinedIcon fontSize="small" />
                        ) : (
                          <VisibilityOutlinedIcon fontSize="small" />
                        )}
                      </IconButton>
                    </Tooltip>
                    {canWrite ? (
                      <Tooltip title="Delete">
                        <IconButton
                          size="small"
                          color="error"
                          aria-label={`Delete ${entry.key}`}
                          onClick={() => {
                            open({ kind: "delete", entry });
                          }}
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}

      {nextAfter === null ? null : (
        <Stack direction="row" justifyContent="center">
          <Button onClick={loadMore} loading={isLoadingMore}>
            Load more
          </Button>
        </Stack>
      )}

      {dialog?.kind === "view" ? (
        <StoreEntryDialog
          key={`${dialog.entry.key}@${String(dialog.entry.version)}`}
          entry={dialog.entry}
          writer={writerOf(dialog.entry)}
          canWrite={canWrite}
          isSaving={isSaving}
          errorMessage={dialogError}
          onClose={close}
          onConfirm={(value) => {
            handleSave(dialog.entry, value);
          }}
        />
      ) : null}
      {dialog?.kind === "delete" ? (
        <DeleteStoreEntryDialog
          key={`${dialog.entry.key}@${String(dialog.entry.version)}`}
          entry={dialog.entry}
          isSaving={isSaving}
          errorMessage={dialogError}
          onClose={close}
          onConfirm={() => {
            handleDelete(dialog.entry);
          }}
        />
      ) : null}
    </Stack>
  );
}
