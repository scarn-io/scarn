import { describe, expect, test } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { CoreValidationError } from "@/lib/errors";
import {
  deriveArtifactObjectKey,
  normalizeRelativeStorePath,
} from "@/tasks/task-artifact/domain/artifact-object-key";

describe("normalizeRelativeStorePath", () => {
  test("collapses leading './' and redundant slashes", () => {
    expect(normalizeRelativeStorePath("./reports//out.txt")).toBe(
      "reports/out.txt",
    );
    expect(normalizeRelativeStorePath("  a/b/c.json  ")).toBe("a/b/c.json");
  });

  test("rejects empty or whitespace-only paths", () => {
    for (const bad of ["", "   ", "./", "."]) {
      try {
        normalizeRelativeStorePath(bad);
        throw new Error(`expected '${bad}' to be rejected`);
      } catch (error) {
        expect(error).toBeInstanceOf(CoreValidationError);
        expect((error as CoreValidationError).code).toBe(
          "INVALID_ARTIFACT_PATH",
        );
      }
    }
  });

  test("rejects absolute paths", () => {
    expect(() => normalizeRelativeStorePath("/etc/passwd")).toThrow(
      CoreValidationError,
    );
  });

  test("rejects backslashes", () => {
    expect(() => normalizeRelativeStorePath("reports\\out.txt")).toThrow(
      CoreValidationError,
    );
  });

  test("rejects '..' traversal segments", () => {
    for (const bad of ["../secret", "reports/../../etc", "a/../b"]) {
      try {
        normalizeRelativeStorePath(bad);
        throw new Error(`expected '${bad}' to be rejected`);
      } catch (error) {
        expect(error).toBeInstanceOf(CoreValidationError);
        expect((error as CoreValidationError).code).toBe(
          "INVALID_ARTIFACT_PATH",
        );
      }
    }
  });
});

describe("deriveArtifactObjectKey", () => {
  test("produces artifacts/<projectId>/<taskRunId>/<normalized>", () => {
    const projectId = createUuidV7();
    const taskRunId = createUuidV7();

    const key = deriveArtifactObjectKey({
      projectId,
      taskRunId: taskRunId,
      relativeStorePath: "./reports//summary.json",
    });

    expect(key).toBe(
      `artifacts/${projectId}/${taskRunId}/reports/summary.json`,
    );
  });

  test("propagates path validation failures", () => {
    const projectId = createUuidV7();
    const taskRunId = createUuidV7();

    expect(() =>
      deriveArtifactObjectKey({
        projectId,
        taskRunId: taskRunId,
        relativeStorePath: "../escape",
      }),
    ).toThrow(CoreValidationError);
  });
});
