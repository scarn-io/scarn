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
  Stack,
} from "@mui/material";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { parseUuidV7, type SetupContract } from "@scarn/api/frontend-contracts";
import { unwrapTreatyResponse } from "@/app/_lib/scarn-treaty";
import { LibraryOptionsForm } from "@/components/library/library-options-form";
import { libraryOptionsIssues } from "@/components/library/library-options-issues";
import { findLibraryEntry, type LibraryState } from "@/components/pipeline-builder/use-library";
import { setupActionFailure, type SetupActionFailure } from "./setup-action-errors";
import { setupsApi } from "./use-setup";

/** A refused action's message and the definitions outside the setup it would break. */
export function SetupActionError({ failure }: { failure: SetupActionFailure }) {
  return (
    <Alert severity="error" role="alert">
      {failure.message}
      {failure.dependents.length === 0 ? null : (
        <ul aria-label="Dependents" style={{ margin: "4px 0 0", paddingLeft: 18 }}>
          {failure.dependents.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </Alert>
  );
}

const setupRoute = (setup: SetupContract) =>
  setupsApi(setup.projectId)({ setupId: parseUuidV7(setup.id) });

/**
 * Reconfigure: the library entry's options form, prefilled with the setup's
 * options; applying rebuilds the setup. Invalid options show under their
 * fields; any other refusal (e.g. dependents that would break) shows above.
 */
export function ReconfigureDialog({
  setup,
  library,
  onClose,
  onDone,
}: {
  setup: Extract<SetupContract, { kind: "library" }>;
  library: LibraryState;
  onClose: () => void;
  onDone: (setup: SetupContract) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SetupActionFailure | null>(null);
  const entry = findLibraryEntry(library, setup.entryRef);

  const apply = async (options: AnyJsonObject) => {
    setBusy(true);
    setFailure(null);
    try {
      const result = await unwrapTreatyResponse(
        setupRoute(setup).reconfigure.post({ options }),
      );
      onDone(result.setup);
      return null;
       
    } catch (error: unknown) {
      const issues = libraryOptionsIssues(error);
      if (issues === null) {
        setFailure(setupActionFailure(error, "Couldn't reconfigure. Try again."));
      }
      return issues ?? [];
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Reconfigure {setup.key}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {failure === null ? null : <SetupActionError failure={failure} />}
          {library.status === "loading" ? (
            <DialogContentText>Loading options…</DialogContentText>
          ) : entry === null ? (
            <Alert severity="warning">
              {setup.entryRef} is not in this project&apos;s library.
            </Alert>
          ) : (
            <LibraryOptionsForm
              schema={entry.optionsSchema}
              options={setup.options}
              busy={busy}
              submitLabel="Reconfigure"
              onApply={apply}
            />
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Uninstall, behind a confirmation: archives what the setup owns. */
export function UninstallDialog({
  setup,
  onClose,
  onDone,
}: {
  setup: SetupContract;
  onClose: () => void;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SetupActionFailure | null>(null);

  const confirm = async () => {
    setBusy(true);
    setFailure(null);
    try {
      await unwrapTreatyResponse(setupRoute(setup).delete());
      onDone();
       
    } catch (error: unknown) {
      setFailure(setupActionFailure(error, "Couldn't uninstall. Try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Uninstall {setup.key}?</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <DialogContentText>
            This archives the steps and pipeline {setup.key} owns and turns off
            its automation. Keys already moved to git are left alone.
          </DialogContentText>
          {failure === null ? null : <SetupActionError failure={failure} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          color="error"
          variant="contained"
          disabled={busy}
          onClick={() => {
            void confirm();
          }}
        >
          Uninstall
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Upgrade: rebuilds the setup at the server's SDK version. */
export async function upgradeSetup(
  setup: SetupContract,
): Promise<{ ok: true; setup: SetupContract } | { ok: false; failure: SetupActionFailure }> {
  try {
    const result = await unwrapTreatyResponse(setupRoute(setup).upgrade.post());
    return { ok: true, setup: result.setup };
     
  } catch (error: unknown) {
    return { ok: false, failure: setupActionFailure(error, "Couldn't upgrade. Try again.") };
  }
}
