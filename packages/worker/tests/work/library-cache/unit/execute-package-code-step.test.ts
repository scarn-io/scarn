/**
 * A package code step runs end to end through `executeCodeStep` and the real
 * runner under bun, from a workspace with no `.scarn/pipeline-builder` and no
 * `@scarn/sdk`: the package comes from the library cache (fed by a fake
 * registry), the factory builds the step from `options`, and its key is
 * checked against the step's.
 */
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  createLibraryCache,
  PackageIntegrityError,
  type LibraryCache,
} from "../../../../src/work/library-cache/library-cache";
import {
  executeCodeStep,
  type RunCodeStepCommand,
} from "../../../../src/work/task-run/application/execute-code-step";
import {
  fakeFetcher,
  packageEntrypoint,
  packFixturePackage,
  type FixtureTarball,
} from "../helpers/fixture-package";

/**
 * Runs the real runner on the host like `defaultRunCodeStepCommand`, but
 * with `sh -c`: macOS's bash 3.2 kills `sh -lc` when the command is longer
 * than about 970 characters, which these temp-folder paths exceed.
 */
const runOnHost: RunCodeStepCommand = async (command) => {
  const child = Bun.spawn(["sh", "-c", command.shellCommand], {
    env: { ...process.env, ...command.env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
};

const stepEnv = {
  PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env["PATH"] ?? ""}`,
};

describe("package code step", () => {
  let workspacePath: string;
  let cacheRoot: string;

  beforeEach(async () => {
    workspacePath = await mkdtemp(
      path.join(os.tmpdir(), "scarn-package-step-"),
    );
    cacheRoot = await mkdtemp(path.join(os.tmpdir(), "scarn-package-cache-"));
  });

  afterEach(async () => {
    await rm(workspacePath, { recursive: true, force: true });
    await rm(cacheRoot, { recursive: true, force: true });
  });

  const run = async (input: {
    tarball: FixtureTarball;
    libraryCache: LibraryCache;
    stepKey?: string;
    overrides?: Record<string, unknown>;
    runCommand?: RunCodeStepCommand;
  }) => {
    await executeCodeStep(
      {
        environment: {
          workspacePath,
          workspaceFolder: workspacePath,
          runtimeContainerId: null,
        },
        entrypointJson: packageEntrypoint(input.tarball, input.overrides),
        stepKey: input.stepKey ?? "fixture-step",
        declaredErrors: [],
        inputJson: { n: 3 },
        runtime: "bun",
        stepEnv,
      },
      {
        runCommand: input.runCommand ?? runOnHost,
        libraryCache: input.libraryCache,
      },
    );
    return JSON.parse(
      await readFile(
        path.join(workspacePath, ".scarn", "step-findings-submission.json"),
        "utf8",
      ),
    ) as unknown;
  };

  test("runs with no .scarn/pipeline-builder in the repo and leaves nothing behind", async () => {
    const tarball = await packFixturePackage("1.0.0");
    const libraryCache = createLibraryCache({
      root: cacheRoot,
      fetcher: fakeFetcher([tarball]),
    });

    const findings = await run({
      tarball,
      libraryCache,
      overrides: { options: { key: "fixture-step", factor: 5 } },
    });

    expect(findings).toEqual({
      findingsJson: { version: "1.0.0", doubled: 15 },
    });
    expect(
      await stat(path.join(workspacePath, ".scarn", "pipeline-builder")).then(
        () => true,
        () => false,
      ),
    ).toBe(false);
    expect(await readdir(path.join(workspacePath, ".scarn", "tmp"))).toEqual(
      [],
    );
  });

  test("two versions in the cache don't interfere", async () => {
    const v1 = await packFixturePackage("1.0.0");
    const v2 = await packFixturePackage("2.0.0");
    const libraryCache = createLibraryCache({
      root: cacheRoot,
      fetcher: fakeFetcher([v1, v2]),
    });

    expect(await run({ tarball: v1, libraryCache })).toEqual({
      findingsJson: { version: "1.0.0", doubled: 6 },
    });
    expect(await run({ tarball: v2, libraryCache })).toEqual({
      findingsJson: { version: "2.0.0", doubled: 6 },
    });
    expect(await run({ tarball: v1, libraryCache })).toEqual({
      findingsJson: { version: "1.0.0", doubled: 6 },
    });
  });

  test("an integrity mismatch fails before running anything", async () => {
    const tarball = await packFixturePackage("1.0.0");
    const other = await packFixturePackage("1.0.1");
    const commands: string[] = [];

    let failure: unknown;
    try {
      await run({
        tarball,
        libraryCache: createLibraryCache({
          root: cacheRoot,
          fetcher: fakeFetcher([tarball]),
        }),
        overrides: { integrity: other.integrity },
        runCommand: (command) => {
          commands.push(command.shellCommand);
          return Promise.resolve({ exitCode: 0, stdout: "", stderr: "" });
        },
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(PackageIntegrityError);
    expect(commands).toEqual([]);
    expect(await readdir(cacheRoot)).toEqual([]);
  });

  test("fails when the factory returns a step with another key", async () => {
    const tarball = await packFixturePackage("1.0.0");
    const libraryCache = createLibraryCache({
      root: cacheRoot,
      fetcher: fakeFetcher([tarball]),
    });

    await expect(
      run({ tarball, libraryCache, stepKey: "the-real-key" }),
    ).rejects.toThrow('returned the step "fixture-step", not "the-real-key"');
  });

  test("fails when the module has no such factory", async () => {
    const tarball = await packFixturePackage("1.0.0");
    const libraryCache = createLibraryCache({
      root: cacheRoot,
      fetcher: fakeFetcher([tarball]),
    });

    await expect(
      run({ tarball, libraryCache, overrides: { factory: "notAFactory" } }),
    ).rejects.toThrow('does not export a function named "notAFactory"');
  });
});
