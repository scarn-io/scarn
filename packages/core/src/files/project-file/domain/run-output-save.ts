import {
  joinPath,
  parseProjectFilePath,
  parseProjectFolderPath,
  type ProjectFilePath,
} from "../contracts/project-file-path";

/**
 * Where Save to Files puts a run output (ADR 0037): a copy, so it outlives
 * the output's retention. One artifact goes to `destination` when it names a
 * file, or under its own file name when `destination` is a folder ending in
 * `/` (or is `/`). A bundle's files go under the folder `destination`,
 * keeping their paths inside the bundle.
 */

const folderOf = (destination: string): string =>
  destination === "/" ? "/" : destination.replace(/\/+$/, "");

export const isFolderDestination = (destination: string): boolean =>
  destination.endsWith("/");

/** The last segment of a run-relative store path. */
export const runOutputFileName = (relativeStorePath: string): string =>
  relativeStorePath.slice(relativeStorePath.lastIndexOf("/") + 1);

export const artifactSavePath = (
  destination: string,
  relativeStorePath: string,
): ProjectFilePath =>
  isFolderDestination(destination)
    ? joinPath(
        parseProjectFolderPath(folderOf(destination)),
        runOutputFileName(relativeStorePath),
      )
    : parseProjectFilePath(destination);

export const bundleMemberSavePath = (
  destination: string,
  memberPath: string,
): ProjectFilePath =>
  joinPath(parseProjectFolderPath(folderOf(destination)), memberPath);
