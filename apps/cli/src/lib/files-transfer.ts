import path from "node:path";
import { CliError } from "./cli-error";
import {
  failure,
  isRunsPath,
  normalizeFilesPath,
  resolveRunOutput,
  runsSegments,
  unwrap,
  type ScarnClient,
} from "./files-api";

/**
 * The byte-moving half of `scarn files`: PUTting an upload, finding the
 * download URL of a file or a `/runs` output (through its artifact), where
 * `put` writes, and the revision `put --overwrite` writes against.
 */

export async function putBytes(
  url: string,
  bytes: Uint8Array<ArrayBuffer>,
): Promise<void> {
  const response = await fetch(url, { method: "PUT", body: bytes });
  if (!response.ok) {
    throw new CliError(
      "files_request_failed",
      `Upload failed (HTTP ${String(response.status)}).`,
    );
  }
}

export async function downloadUrlFor(
  client: ScarnClient,
  projectId: string,
  filePath: string,
): Promise<{ url: string; name: string }> {
  if (isRunsPath(filePath)) {
    const output = await resolveRunOutput(
      client,
      projectId,
      runsSegments(filePath),
    );
    if (output.expired) {
      throw new CliError(
        "file_not_found",
        `${filePath} has expired; its bytes are gone.`,
      );
    }
    const download = unwrap(
      `get ${filePath}`,
      await client.taskRuns.getArtifactDownloadUrl({
        path: { taskRunId: output.taskRunId, artifactId: output.artifactId },
      }),
    );
    if (download.url === null) {
      throw new CliError(
        "files_request_failed",
        `${filePath} has no download URL (the object store cannot presign one).`,
      );
    }
    return { url: download.url, name: output.name };
  }
  const download = unwrap(
    `get ${filePath}`,
    await client.projectFiles.getProjectFileDownloadUrl({
      path: { projectId },
      query: { path: filePath },
    }),
  );
  if (download.url === null) {
    throw new CliError(
      "files_request_failed",
      `${filePath} has no download URL (the object store cannot presign one).`,
    );
  }
  return { url: download.url, name: download.file.name };
}

/** `/docs/` (a folder) takes the local file's name; anything else is the file. */
export function putTarget(local: string, target: string): string {
  const folder = target.trim().endsWith("/");
  const normalized = normalizeFilesPath(target);
  if (!folder) return normalized;
  const base = normalized === "/" ? "" : normalized;
  return `${base}/${path.basename(local)}`;
}

export async function currentRevision(
  client: ScarnClient,
  projectId: string,
  filePath: string,
): Promise<number> {
  const result = await client.projectFiles.getProjectFile({
    path: { projectId },
    query: { path: filePath },
  });
  if (result.error === undefined) return result.data.revision;
  if (result.error.code === "FILES_NOT_FOUND") return 0;
  throw failure(`read ${filePath}`, result.error);
}
