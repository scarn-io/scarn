/**
 * Each user-repo tool launch point checks the installed `@scarn/sdk` before
 * running anything against it: an old-SDK fixture fails fast with
 * `SDK_VERSION_UNSUPPORTED` and no subprocess or command runs.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SDK_VERSION_UNSUPPORTED } from "../../../../src/pipelines/pipeline-definitions/infra/check-installed-sdk-version";
import { runBuildScript } from "../../../../src/pipelines/pipeline-definitions/infra/run-build-script";
import { computeStudioState } from "../../../../src/pipelines/pipeline-studio/application/compute-studio-snapshot";
import { executeCodeStep } from "../../../../src/work/task-run/application/execute-code-step";
import { captureRejection } from "../../../support/capture-rejection";
import { installFakeSdk } from "../../../support/fake-installed-sdk";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "scarn-sdk-version-callers-"));
  writeFileSync(join(root, "bun.lock"), "");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("SDK version check callers", () => {
  test("runBuildScript rejects an old SDK before spawning", async () => {
    installFakeSdk(root, "0.8.0");
    const error = await captureRejection(
      runBuildScript(root, [join(root, "pipeline.ts")]),
    );
    expect(error).toMatchObject({ code: SDK_VERSION_UNSUPPORTED });
  });

  test("computeStudioState reports an old SDK as a snapshot error", async () => {
    installFakeSdk(root, "0.8.0");
    const state = await computeStudioState(root);
    expect(state.snapshot.status).toBe("error");
    if (state.snapshot.status === "error") {
      expect(state.snapshot.message).toContain("Upgrade @scarn/sdk to >=");
    }
  });

  test("executeCodeStep rejects an old SDK before running the step", async () => {
    const builderDir = join(root, ".scarn", "pipeline-builder");
    mkdirSync(builderDir, { recursive: true });
    installFakeSdk(builderDir, "0.8.0");
    let ran = false;
    const error = await captureRejection(
      executeCodeStep(
        {
          environment: {
            workspacePath: root,
            workspaceFolder: "/workspaces/repo",
            runtimeContainerId: null,
          },
          entrypointJson: {
            sourceFile: ".scarn/pipeline-builder/review-file-step.ts",
          },
          stepKey: "review-file",
          declaredErrors: [],
          inputJson: null,
        },
        {
          runCommand: () => {
            ran = true;
            return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
          },
        },
      ),
    );
    expect(error).toMatchObject({ code: SDK_VERSION_UNSUPPORTED });
    expect(ran).toBe(false);
  });

  test("executeCodeStep runs against a workspace 0.0.0 SDK", async () => {
    const builderDir = join(root, ".scarn", "pipeline-builder");
    mkdirSync(builderDir, { recursive: true });
    installFakeSdk(builderDir, "0.0.0");
    let ran = false;
    await executeCodeStep(
      {
        environment: {
          workspacePath: root,
          workspaceFolder: "/workspaces/repo",
          runtimeContainerId: null,
        },
        entrypointJson: {
          sourceFile: ".scarn/pipeline-builder/review-file-step.ts",
        },
        stepKey: "review-file",
        declaredErrors: [],
        inputJson: null,
      },
      {
        runCommand: () => {
          ran = true;
          return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
        },
      },
    );
    expect(ran).toBe(true);
  });
});
