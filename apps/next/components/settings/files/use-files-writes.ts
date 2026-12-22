"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiErrorCode } from "@/app/_lib/api-error";
import {
  FILES_REVISION_CONFLICT,
  existingRevision,
  filesWriteErrorMessage,
} from "./files-messages";
import {
  deleteProjectPaths,
  joinFilePath,
  moveProjectPath,
  uploadProjectFile,
  type WriteResult,
  type WriteTarget,
} from "./files-upload";
import type { UploadDestination } from "./files-write-dialogs";

type PendingUpload = { file: File; path: string };
type Overwrite = PendingUpload & { revision: number };

export type FilesDialog =
  | { kind: "upload"; files: File[]; folder: string }
  | { kind: "overwrite"; uploads: Overwrite[] }
  | { kind: "move"; target: WriteTarget }
  | { kind: "delete"; targets: WriteTarget[] };

const UPLOAD_FAILED = "Couldn't upload that file. Try again.";
const MOVE_FAILED = "Couldn't move that. Try again.";
const DELETE_FAILED = "Couldn't delete that. Try again.";

const parentOf = (path: string): string => {
  const parent = path.slice(0, path.lastIndexOf("/"));
  return parent === "" ? "/" : parent;
};

/** A move destination: a bare name renames in place, a path moves. */
export const resolveMovePath = (from: string, input: string): string =>
  input.includes("/") ? input : joinFilePath(parentOf(from), input);

const plural = (count: number, noun: string) =>
  `${String(count)} ${noun}${count === 1 ? "" : "s"}`;

/**
 * The write actions of Settings → Files: which dialog is open, the request
 * in flight and its error, and the message after a write. Every write ends
 * with `router.refresh()`, so the listing and usage show what changed. An
 * error shows in the open dialog, or above the table once it has closed.
 */
export function useFilesWrites(
  projectId: string,
  { onPathsGone }: { onPathsGone: (paths: string[]) => void },
) {
  const router = useRouter();
  const [dialog, setDialog] = useState<FilesDialog | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const open = (next: FilesDialog) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setDialog(next);
  };

  const close = () => {
    if (isSaving) return;
    setDialog(null);
    setErrorMessage(null);
  };

  const finish = (message: string) => {
    setDialog(null);
    setSuccessMessage(message);
    router.refresh();
  };

  const guard = async (work: () => Promise<void>, fallback: string) => {
    setErrorMessage(null);
    setIsSaving(true);
    try {
      await work();
    } catch {
      setErrorMessage(fallback);
    } finally {
      setIsSaving(false);
    }
  };

  // eslint-disable-next-line local/no-unknown-parameter-type
  const fail = (error: unknown, fallback: string) => {
    setErrorMessage(filesWriteErrorMessage(error, fallback));
    if (apiErrorCode(error) === FILES_REVISION_CONFLICT) router.refresh();
  };

  const uploadedMessage = (count: number, folder: string) =>
    `Uploaded ${plural(count, "file")} to ${folder}.`;

  const upload = (files: File[], destination: UploadDestination) =>
    guard(async () => {
      const pending: PendingUpload[] = files.map((file) => ({
        file,
        path: joinFilePath(destination.folder, destination.name ?? file.name),
      }));
      const overwrites: Overwrite[] = [];
      let uploaded = 0;
      for (const [index, item] of pending.entries()) {
        const result = await uploadProjectFile(
          projectId,
          item.file,
          item.path,
          0,
        );
        if (result.ok) {
          uploaded += 1;
          continue;
        }
        const revision = existingRevision(result.error);
        if (revision !== null) {
          overwrites.push({ ...item, revision });
          continue;
        }
        fail(result.error, UPLOAD_FAILED);
        const left = pending.slice(index).map((rest) => rest.file);
        if (uploaded > 0) router.refresh();
        setDialog({ kind: "upload", files: left, folder: destination.folder });
        return;
      }
      if (overwrites.length > 0) {
        if (uploaded > 0) router.refresh();
        setDialog({ kind: "overwrite", uploads: overwrites });
        return;
      }
      finish(uploadedMessage(uploaded, parentOf(pending[0]?.path ?? "/x")));
    }, UPLOAD_FAILED);

  const overwrite = (uploads: Overwrite[]) =>
    guard(async () => {
      for (const [index, item] of uploads.entries()) {
        const result = await uploadProjectFile(
          projectId,
          item.file,
          item.path,
          item.revision,
        );
        if (!result.ok) {
          fail(result.error, UPLOAD_FAILED);
          if (index > 0) router.refresh();
          setDialog(null);
          return;
        }
      }
      finish(`Replaced ${plural(uploads.length, "file")}.`);
    }, UPLOAD_FAILED);

  const settle = (result: WriteResult, fallback: string, onOk: () => void) => {
    if (result.ok) onOk();
    else fail(result.error, fallback);
  };

  const move = (target: WriteTarget, input: string) =>
    guard(async () => {
      const to = resolveMovePath(target.path, input);
      const result = await moveProjectPath(projectId, target.path, to);
      settle(result, MOVE_FAILED, () => {
        onPathsGone([target.path]);
        finish(`Moved ${target.path} to ${to}.`);
      });
    }, MOVE_FAILED);

  const remove = (targets: WriteTarget[]) =>
    guard(async () => {
      const [only] = targets;
      const ifRevision =
        targets.length === 1 && only?.type === "file"
          ? only.revision
          : undefined;
      const paths = targets.map((target) => target.path);
      const result = await deleteProjectPaths(projectId, paths, ifRevision);
      settle(result, DELETE_FAILED, () => {
        onPathsGone(paths);
        finish(
          targets.length === 1 && only
            ? `Deleted ${only.path}.`
            : `Deleted ${plural(targets.length, "file")}.`,
        );
      });
    }, DELETE_FAILED);

  return {
    dialog,
    isSaving,
    errorMessage,
    successMessage,
    open,
    close,
    upload,
    overwrite,
    move,
    remove,
  };
}

export type FilesWrites = ReturnType<typeof useFilesWrites>;
