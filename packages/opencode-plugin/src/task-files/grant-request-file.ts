/**
 * Where the opencode plugin's `scarn-request-access` tool records an
 * agent's grant request in the workspace; the worker reads it from there.
 */
import path from "node:path";
import { GRANT_REQUEST_RELATIVE_PATH } from "@scarn/shared-core/task-files";

export function buildGrantRequestPath(workspacePath: string): string {
  return path.join(workspacePath, GRANT_REQUEST_RELATIVE_PATH);
}
