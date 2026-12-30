/**
 * A code step's `context.run`: from the worker context, through
 * `startProcessClaimedTaskRun`, `executeCodeStep` and the real runner under
 * bun, to `fn`.
 *
 *   - `fn` gets the context's `run`, whose `taskId` is the Task, not
 *     `task.id` (the attempt);
 *   - a context from a server too old to send `run` still runs the step, with
 *     every field null;
 *   - a step that also declares `connectors` gets both.
 */
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";
import {
  defaultRunCodeStepCommand,
  executeCodeStep,
  type RunCodeStepCommand,
} from "../../../../src/work/task-run/application/execute-code-step";
import { startProcessClaimedTaskRun } from "../../../../src/work/task-run/application/process-claimed-task-run";
import type { TaskRunLocation } from "../../../../src/work/task-run/contracts/task-run-contracts";
import {
  projectId,
  requestedByUserId,
  taskRunId,
} from "./helpers/claimed-task-fixtures";
import { buildCodeStepDeps } from "./helpers/code-step-deps";

const SDK_PACKAGE_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../sdks/js",
);
const SOURCE_FILE = ".scarn/pipeline-builder/step.ts";

const run: TaskRunLocation = {
  taskId: "01966a2c-9494-7db5-aa46-0f8f5cbbe0a1",
  pipelineRunId: "01966a2c-9494-7db5-aa46-0f8f5cbbe0a2",
  nodeId: "run-ci",
  taskRunUrl: "https://scarn.test/acme/shop/runs/it's-this-one",
};
const unknownRun = {
  taskId: null,
  pipelineRunId: null,
  nodeId: null,
  taskRunUrl: null,
};

const RUN_STEP = `
import { defineCodeStep } from "@scarn/sdk/steps";

export const step = defineCodeStep({
  key: "where-am-i",
  name: "Where am I",
  fn: (input, { run }) => ({ input, run }),
});
`;

const CONNECTORS_STEP = `
import { defineConnector, Mcp } from "@scarn/sdk/connectors";
import { defineCodeStep } from "@scarn/sdk/steps";

const docs = defineConnector({
  id: "docs",
  label: "Docs",
  description: "The docs.",
  backend: Mcp.ref("docs"),
});

export const step = defineCodeStep({
  key: "where-am-i",
  name: "Where am I",
  connectors: { docs },
  fn: (_input, { connectors, run }) => ({
    hasClient: typeof connectors.docs.call === "function",
    run,
  }),
});
`;

describe("a code step's context.run", () => {
  let workspacePath: string;

  beforeEach(async () => {
    workspacePath = await mkdtemp(path.join(os.tmpdir(), "scarn-step-run-"));
    await mkdir(path.join(workspacePath, ".scarn", "pipeline-builder"), {
      recursive: true,
    });
    const scopeDir = path.join(workspacePath, "node_modules", "@scarn");
    await mkdir(scopeDir, { recursive: true });
    await symlink(SDK_PACKAGE_DIR, path.join(scopeDir, "sdk"));
  });

  afterEach(async () => {
    await rm(workspacePath, { recursive: true, force: true });
  });

  async function readResult(): Promise<unknown> {
    const submission = JSON.parse(
      await readFile(
        path.join(workspacePath, ".scarn", "step-findings-submission.json"),
        "utf8",
      ),
    ) as { findingsJson: unknown };
    return submission.findingsJson;
  }

  async function execute(
    moduleSource: string,
    stepRun: TaskRunLocation | undefined,
  ): Promise<unknown> {
    await writeFile(path.join(workspacePath, SOURCE_FILE), moduleSource);
    await executeCodeStep(
      {
        environment: {
          workspacePath,
          workspaceFolder: workspacePath,
          runtimeContainerId: null,
        },
        entrypointJson: { sourceFile: SOURCE_FILE },
        stepKey: "where-am-i",
        declaredErrors: [],
        inputJson: { n: 1 },
        run: stepRun,
        runtime: "bun",
        stepEnv: {
          PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env["PATH"] ?? ""}`,
        },
      },
      { runCommand: defaultRunCodeStepCommand },
    );
    return readResult();
  }

  /** The runner's input file, as the claimed run wrote it for the step. */
  async function claimedRunnerInput(
    contextRun: TaskRunLocation | undefined,
  ): Promise<unknown> {
    const inputs: unknown[] = [];
    const runCodeStepCommand: RunCodeStepCommand = async ({ shellCommand }) => {
      const name = /code-step-input-[^'/]+\.json/.exec(shellCommand)?.[0] ?? "";
      inputs.push(
        JSON.parse(
          await readFile(
            path.join(workspacePath, ".scarn", "tmp", name),
            "utf8",
          ),
        ),
      );
      return { exitCode: 0, stdout: "", stderr: "" };
    };
    const { deps, tracker } = buildCodeStepDeps({
      workspacePath,
      entrypointJson: { sourceFile: SOURCE_FILE },
      runCodeStepCommand,
      ...(contextRun ? { run: contextRun } : {}),
    });
    await startProcessClaimedTaskRun(
      {
        projectId,
        requestedByUserId,
        claim: { task: { id: taskRunId }, claimToken: "claim-token" },
        leaseDurationSeconds: 30,
      },
      deps,
      deps.workerClient,
      tracker,
      {
        registerSecretValues: vi.fn(),
        attachOpencodeTail: vi.fn(),
        attachConversationStream: vi.fn(),
        shipDevcontainerLogLine: vi.fn(),
        shipCodeStepOutputLine: vi.fn(),
      },
    );
    expect(inputs).toHaveLength(1);
    return inputs[0];
  }

  test("a claimed run hands the runner the context's run, whose taskId is not task.id", async () => {
    expect(run.taskId).not.toBe(taskRunId);
    expect(await claimedRunnerInput(run)).toMatchObject({ run });
  });

  test("a claimed run whose context has no run hands over nulls, not task.id", async () => {
    expect(await claimedRunnerInput(undefined)).toMatchObject({
      run: unknownRun,
    });
  });

  test("the runner passes run to fn, beside the step's input", async () => {
    expect(await execute(RUN_STEP, run)).toEqual({ input: { n: 1 }, run });
  });

  test("without a run, the step still runs and every field is null", async () => {
    expect(await execute(RUN_STEP, undefined)).toEqual({
      input: { n: 1 },
      run: unknownRun,
    });
  });

  test("a step with connectors gets run too", async () => {
    expect(await execute(CONNECTORS_STEP, run)).toEqual({
      hasClient: true,
      run,
    });
  });
});
