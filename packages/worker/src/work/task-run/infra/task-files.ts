/**
 * The worker's side of the files an agent's tools leave in the workspace:
 * it reads the grant request to send with a yield, and deletes the grant
 * request and the work item changes when a run's workspace is set up.
 */
import { readFile, rm } from "node:fs/promises";
import {
  GRANT_REQUEST_RELATIVE_PATH,
  grantRequestSchema,
  type GrantRequest,
} from "@scarn/shared-core/task-files";
import {
  buildGrantRequestPath,
  buildWorkItemChangesPath,
} from "@scarn/opencode-plugin";

/** The recorded request, or null when there is none. Throws when malformed. */
export async function readGrantRequest(
  workspacePath: string,
): Promise<GrantRequest | null> {
  let raw: string;
  try {
    raw = await readFile(buildGrantRequestPath(workspacePath), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }
    throw error;
  }
  const parsed = grantRequestSchema.safeParse(JSON.parse(raw));
  if (!parsed.success) {
    throw new Error(
      `${GRANT_REQUEST_RELATIVE_PATH} is malformed: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

/** Deletes the file: after it is sent, and when a run's workspace is set up. */
export async function removeGrantRequest(workspacePath: string): Promise<void> {
  await rm(buildGrantRequestPath(workspacePath), { force: true });
}

/**
 * Deletes the work item changes file. Called when a run's workspace is set
 * up, so changes committed on an earlier step's branch are never sent again.
 */
export async function removeWorkItemChanges(
  workspacePath: string,
): Promise<void> {
  await rm(buildWorkItemChangesPath(workspacePath), { force: true });
}
