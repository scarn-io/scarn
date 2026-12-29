import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import type { Grant } from "@scarn/sdk/steps";
import {
  buildCurrentExecutionInfoPath,
  writeCurrentExecutionInfoFile,
} from "../../../../src/work/task-run/application/process-project-work-findings";

describe("writeCurrentExecutionInfoFile grants", () => {
  test.concurrent(
    "writes files grants beside work item grants, for the plugin to split",
    async () => {
      const workspacePath = await mkdtemp(
        path.join(os.tmpdir(), "scarn-current-execution-files-"),
      );
      const grants: Grant[] = [
        { resource: "workItem", action: "read", scope: "self" },
        { resource: "files", action: "read", path: "/inputs" },
        {
          resource: "files",
          action: "write",
          path: "/reports",
          overwrite: true,
        },
      ];

      await writeCurrentExecutionInfoFile(workspacePath, {
        taskRunId: "task-id",
        resultSchemaJson: null,
        turnsRemaining: null,
        grants,
      });

      const written = JSON.parse(
        await readFile(buildCurrentExecutionInfoPath(workspacePath), "utf8"),
      ) as { grants: unknown };
      expect(written.grants).toEqual(grants);
    },
  );
});
