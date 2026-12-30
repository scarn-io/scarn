/**
 * `scarn/github-ci` across the worker: the run-commands step fails under
 * `executeCodeStep` and the real runner, and the error's message goes to the
 * complete-check step, as the pipeline's catch does. The check must show the
 * command's report, not the worker's text or the raw output around it.
 */
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  MCP_BRIDGE_TOKEN_ENV,
  MCP_BRIDGE_URL_ENV,
  mcpBridgeCallRequestSchema,
  type McpBridgeCallRequest,
} from "@scarn/sdk/contracts/mcp-bridge";
import { githubCiCompleteCheck } from "@scarn/sdk/library/github";
import { failStep } from "@scarn/sdk/steps";
import { createFakeRun } from "@scarn/sdk/testing";
import {
  defaultRunCodeStepCommand,
  executeCodeStep,
} from "../../../../src/work/task-run/application/execute-code-step";

const SDK_PACKAGE_DIR = path.resolve(import.meta.dir, "../../../../../sdks/js");
const SOURCE_FILE = ".scarn/pipeline-builder/step.ts";
const SHA = "f95f852bd8fca8fcc58a9a2d6c842781e32a215e";
const BEGIN = `[scarn-ci:${SHA}:begin]`;
const END = `[scarn-ci:${SHA}:end]`;

describe("a failed github-ci command's report", () => {
  let workspacePath: string;

  beforeEach(async () => {
    workspacePath = await mkdtemp(path.join(os.tmpdir(), "scarn-github-ci-"));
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

  async function failureMessage(command: string): Promise<string> {
    const options = {
      key: "run-commands",
      commands: [command],
      runtime: { kind: "devcontainer" },
    };
    await writeFile(
      path.join(workspacePath, SOURCE_FILE),
      `import { githubCiRunCommands } from "@scarn/sdk/library/github";
export const step = githubCiRunCommands(${JSON.stringify(options)});
`,
    );
    try {
      await executeCodeStep(
        {
          environment: {
            workspacePath,
            workspaceFolder: workspacePath,
            runtimeContainerId: null,
          },
          entrypointJson: { sourceFile: SOURCE_FILE },
          stepKey: options.key,
          declaredErrors: [],
          inputJson: { sha: SHA },
          runtime: "bun",
          stepEnv: {
            PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env["PATH"] ?? ""}`,
          },
        },
        { runCommand: defaultRunCodeStepCommand },
      );
    } catch (error) {
      if (error instanceof Error) return error.message;
      throw error;
    }
    throw new Error("expected the step to fail");
  }

  /** Runs complete-check against a local MCP bridge and returns its call. */
  async function completeCheck(message: string): Promise<McpBridgeCallRequest> {
    const calls: McpBridgeCallRequest[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: async (request) => {
        calls.push(mcpBridgeCallRequestSchema.parse(await request.json()));
        return Response.json({
          status: "ok",
          content: [{ type: "text", text: "{}" }],
          structuredContent: null,
        });
      },
    });
    const previousUrl = process.env[MCP_BRIDGE_URL_ENV];
    const previousToken = process.env[MCP_BRIDGE_TOKEN_ENV];
    process.env[MCP_BRIDGE_URL_ENV] = `http://127.0.0.1:${String(server.port)}`;
    process.env[MCP_BRIDGE_TOKEN_ENV] = "test-token";
    try {
      await githubCiCompleteCheck({ key: "complete-check" }).entrypoint?.fn(
        {
          owner: "acme",
          repo: "shop",
          sha: SHA,
          checkRunId: 4242,
          conclusion: "failure",
          message,
        },
        { artifactsDir: "/unused", fail: failStep, run: createFakeRun() },
      );
    } finally {
      if (previousUrl === undefined)
        Reflect.deleteProperty(process.env, MCP_BRIDGE_URL_ENV);
      else process.env[MCP_BRIDGE_URL_ENV] = previousUrl;
      if (previousToken === undefined)
        Reflect.deleteProperty(process.env, MCP_BRIDGE_TOKEN_ENV);
      else process.env[MCP_BRIDGE_TOKEN_ENV] = previousToken;
      await server.stop(true);
    }
    const [call] = calls;
    if (call === undefined || calls.length !== 1) {
      throw new Error(`expected one call, got ${String(calls.length)}`);
    }
    return call;
  }

  const lastFiftyLines = Array.from({ length: 50 }, (_, index) =>
    String(19_951 + index),
  ).join("\n");

  test("survives more stdout than the message or the check can hold", async () => {
    const command = "seq 1 20000; exit 7";
    const message = await failureMessage(command);
    expect(message).toStartWith("Code task failed (exit code 1) for ");
    expect(message.length).toBeGreaterThan(65_535);

    expect(await completeCheck(message)).toEqual({
      server: "github",
      tool: "update_check_run",
      args: {
        owner: "acme",
        repo: "shop",
        check_run_id: 4242,
        body: {
          conclusion: "failure",
          output: {
            title: "CI failed",
            summary: [
              "This command failed with exit code 7:",
              `\`\`\`\n${command}\n\`\`\``,
              "The last 50 lines of its output (earlier lines cut):",
              `\`\`\`\n${lastFiftyLines}\n\`\`\``,
            ].join("\n\n"),
          },
        },
      },
    });
  });

  test("survives the commit's own markers on stderr and stdout", async () => {
    const markers = `echo '${BEGIN}'; echo raw; echo '${END}'`;
    const message = await failureMessage(
      `{ ${markers}; } >&2; sleep 0.2; ${markers}; exit 1`,
    );
    const { args } = await completeCheck(message);
    const { output } = args["body"] as { output: { summary: string } };
    expect(output.summary).toStartWith("This command failed with exit code 1:");
    expect(output.summary).toEndWith(
      "Its output:\n\n```\n[marker removed]\nraw\n[marker removed]\n[marker removed]\nraw\n[marker removed]\n```",
    );
  });
});
