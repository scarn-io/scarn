"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorMeta } from "@/app/_lib/api-error";
import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import { existingRevision, filesWriteErrorMessage } from "./files-messages";

/** A run output Save to Files copies: one artifact, or a whole bundle. */
export type SaveSource = {
  kind: "artifact" | "bundle";
  id: string;
  /** The artifact's file name, or the bundle's name. */
  name: string;
};

export type SaveDialog =
  | { kind: "destination"; source: SaveSource }
  | {
      kind: "replace";
      source: SaveSource;
      destination: string;
      path: string;
      revision: number;
    };

const SAVE_FAILED = "Couldn't save that to Files. Try again.";

/** Where the dialog starts: `/<file name>`, or `/<bundle name>` for a folder. */
export const defaultSaveDestination = (source: SaveSource): string =>
  `/${source.name}`;

/** `kept/` → `/kept/`: a leading slash, keeping a trailing one. */
export const normalizeSaveDestination = (value: string): string => {
  const trimmed = value.trim();
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
};

const plural = (count: number, noun: string) =>
  `${String(count)} ${noun}${count === 1 ? "" : "s"}`;

/**
 * Save to Files for run outputs: the open dialog, the request in flight and
 * its error, and the message after a save. A save first only creates; when a
 * file is in the way it asks before replacing it, as uploads do. An artifact
 * then replaces that file at the revision it saw; a bundle replaces every
 * file in its way.
 */
export function useSaveToFiles(projectId: string) {
  const router = useRouter();
  const [dialog, setDialog] = useState<SaveDialog | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const open = (source: SaveSource) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setDialog({ kind: "destination", source });
  };

  const close = () => {
    if (isSaving) return;
    setDialog(null);
    setErrorMessage(null);
  };

  const post = async (
    source: SaveSource,
    destination: string,
    ifRevision: number | undefined,
  ) =>
    await getBrowserScarnApiClient()
      .api.projects({ projectId })
      .files.saves.post({
        ...(source.kind === "artifact"
          ? { artifactId: source.id }
          : { bundleId: source.id }),
        destination,
        ...(ifRevision === undefined ? {} : { ifRevision }),
      });

  const run = async (
    source: SaveSource,
    destination: string,
    ifRevision: number | undefined,
  ) => {
    setErrorMessage(null);
    setIsSaving(true);
    try {
      const { data, error } = await post(source, destination, ifRevision);
      if (error) {
        const revision = ifRevision === 0 ? existingRevision(error) : null;
        const path = apiErrorMeta(error)?.["path"];
        if (revision !== null && typeof path === "string") {
          setDialog({ kind: "replace", source, destination, path, revision });
          return;
        }
        setErrorMessage(filesWriteErrorMessage(error, SAVE_FAILED));
        return;
      }
      const [only] = data.files;
      setDialog(null);
      setSuccessMessage(
        data.files.length === 1 && only
          ? `Saved ${source.name} to ${only.path}.`
          : `Saved ${plural(data.files.length, "file")} to ${destination}.`,
      );
      router.refresh();
    } catch {
      setErrorMessage(SAVE_FAILED);
    } finally {
      setIsSaving(false);
    }
  };

  const save = (source: SaveSource, input: string) =>
    run(source, normalizeSaveDestination(input), 0);

  const replace = (pending: Extract<SaveDialog, { kind: "replace" }>) =>
    run(
      pending.source,
      pending.source.kind === "artifact" ? pending.path : pending.destination,
      pending.source.kind === "artifact" ? pending.revision : undefined,
    );

  return {
    dialog,
    isSaving,
    errorMessage,
    successMessage,
    open,
    close,
    save,
    replace,
  };
}

export type SaveToFiles = ReturnType<typeof useSaveToFiles>;
