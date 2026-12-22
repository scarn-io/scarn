import { getBrowserScarnApiClient } from "@/app/_lib/scarn-browser-api-client";
import type { FilesRow } from "./files-rows";

/** A file or folder a person can rename, move or delete. */
export type WriteTarget =
  | { type: "file"; path: string; name: string; revision: number }
  | { type: "folder"; path: string; name: string };

export type WriteResult = { ok: true } | { ok: false; error: unknown };

/** A project file or folder row's target; null for `/runs` and its outputs. */
export const writeTargetOf = (row: FilesRow): WriteTarget | null => {
  if (row.type === "folder") {
    return row.location.area === "project"
      ? { type: "folder", path: row.location.path, name: row.name }
      : null;
  }
  return row.entry.type === "file"
    ? {
        type: "file",
        path: row.entry.path,
        name: row.entry.name,
        revision: row.entry.revision,
      }
    : null;
};

/** `folder` and `name` joined into a path, tolerating stray slashes. */
export const joinFilePath = (folder: string, name: string): string => {
  const trimmed = folder.trim().replace(/\/+$/, "");
  const base = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return `${base === "/" ? "" : base}/${name}`;
};

const filesApi = (projectId: string) =>
  getBrowserScarnApiClient().api.projects({ projectId }).files;

const UPLOAD_FAILED = { status: 0, detail: "upload failed" };

/**
 * Writes `file` at `path`: asks for a presigned upload, PUTs the bytes to
 * it, then records it. `ifRevision: 0` only creates; a revision overwrites
 * the file only if it is still at that revision.
 */
export async function uploadProjectFile(
  projectId: string,
  file: File,
  path: string,
  ifRevision: number,
): Promise<WriteResult> {
  const contentType = file.type === "" ? undefined : file.type;
  const started = await filesApi(projectId).uploads.post({
    path,
    sizeBytes: file.size,
    ifRevision,
    ...(contentType === undefined ? {} : { contentType }),
  });
  if (started.error) {
    return { ok: false, error: started.error };
  }
  const put = await fetch(started.data.uploadUrl, {
    method: "PUT",
    body: file,
    ...(contentType === undefined
      ? {}
      : { headers: { "Content-Type": contentType } }),
  });
  if (!put.ok) return { ok: false, error: UPLOAD_FAILED };
  const recorded = await filesApi(projectId)
    .uploads({ uploadId: started.data.uploadId })
    .record.post({ sizeBytes: file.size });
  if (recorded.error) {
    return { ok: false, error: recorded.error };
  }
  return { ok: true };
}

export async function moveProjectPath(
  projectId: string,
  from: string,
  to: string,
): Promise<WriteResult> {
  const { error } = await filesApi(projectId).moves.post({ from, to });
  return error ? { ok: false, error } : { ok: true };
}

export async function deleteProjectPaths(
  projectId: string,
  paths: string[],
  ifRevision?: number,
): Promise<WriteResult> {
  const { error } = await filesApi(projectId).deletes.post({
    paths,
    ...(ifRevision === undefined ? {} : { ifRevision }),
  });
  return error ? { ok: false, error } : { ok: true };
}
