import type {
  ProjectFileContract,
  ProjectFolderEntryContract,
} from "../contracts/project-file-contracts";
import type { ProjectFileEntity } from "../domain/project-file";
import type { ProjectFolderEntry } from "./project-file-repo";

export const projectFileToContract = (
  file: ProjectFileEntity,
): ProjectFileContract => ({
  id: file.id,
  path: file.path,
  name: file.path.slice(file.path.lastIndexOf("/") + 1),
  revision: file.revision,
  sizeBytes: file.sizeBytes,
  contentType: file.contentType,
  kind: file.kind,
  createdAt: file.createdAt.toISOString(),
  updatedAt: file.updatedAt.toISOString(),
  updatedByUserId: file.updatedByUserId,
  updatedByTaskRunId: file.updatedByTaskRunId,
});

export const projectFolderEntryToContract = (
  entry: ProjectFolderEntry,
): ProjectFolderEntryContract =>
  entry.type === "folder"
    ? { ...entry, updatedAt: entry.updatedAt.toISOString() }
    : { type: "file", ...projectFileToContract(entry.file) };
