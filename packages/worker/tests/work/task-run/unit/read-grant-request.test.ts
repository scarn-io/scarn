import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { buildGrantRequestPath } from "@scarn/opencode-plugin";
import { REPO_WRITE_GRANT } from "@scarn/shared-core/task-files";
import { readGrantRequest } from "../../../../src/work/task-run/infra/task-files";

async function workspaceWith(body: {
  reason: string;
  grants: Record<string, string>[];
}): Promise<string> {
  const workspacePath = await mkdtemp(path.join(os.tmpdir(), "scarn-gr-"));
  const filePath = buildGrantRequestPath(workspacePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(body), "utf8");
  return workspacePath;
}

describe("readGrantRequest", () => {
  test("reads a request for the repo grant alongside a work item grant", async () => {
    const comment = {
      resource: "workItem",
      action: "comment",
      scope: "self",
    } as const;
    const workspacePath = await workspaceWith({
      reason: "To push the fix.",
      grants: [REPO_WRITE_GRANT, comment],
    });

    expect(await readGrantRequest(workspacePath)).toEqual({
      reason: "To push the fix.",
      grants: [REPO_WRITE_GRANT, comment],
    });
  });

  test("refuses a repo grant other than write on self", async () => {
    const workspacePath = await workspaceWith({
      reason: "Why.",
      grants: [{ resource: "repo", action: "read", scope: "self" }],
    });

    let error: unknown = null;
    try {
      await readGrantRequest(workspacePath);
    } catch (caught) {
      error = caught;
    }
    expect(String(error)).toMatch(/malformed/);
  });
});
