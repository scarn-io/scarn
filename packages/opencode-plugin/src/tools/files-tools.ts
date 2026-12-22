import type { Info as ToolInfo } from "@opencode/plugin/promise/tool";
import type { CurrentExecutionInfo } from "./_shared/current-execution";
import { filesGrantsAllowSomewhere } from "./_shared/files-tool-support";
import { createFilesReadTools } from "./scarn-files-read-tools";
import {
  createFilesDeleteTools,
  createFilesWriteTool,
} from "./scarn-files-write-tools";

/**
 * The project files tools a run's step may use, as its files grants allow
 * (and as its prompt's "Project files" section names them): list, read and
 * download with any grant, write with a `write` or `delete` one, move and
 * delete with a `delete` one. None without API access. The API re-checks
 * every call against the grants.
 */
export function createFilesTools(
  directory: string,
  info: CurrentExecutionInfo | null,
): ToolInfo[] {
  if (info === null || info.api === null || info.filesGrants.length === 0) {
    return [];
  }
  const grants = info.filesGrants;
  return [
    ...createFilesReadTools(directory),
    ...(filesGrantsAllowSomewhere(grants, "write")
      ? [createFilesWriteTool(directory, grants)]
      : []),
    ...(filesGrantsAllowSomewhere(grants, "delete")
      ? createFilesDeleteTools(directory)
      : []),
  ];
}
