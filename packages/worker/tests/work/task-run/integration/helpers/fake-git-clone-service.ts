import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { FakeGitRemote } from "./fake-git-remote";
import type {
  CloneRepositoryInput,
  CloneRepositoryResult,
  GitCloneService,
} from "../../../../../src/runtime/runtime-service/application/git-clone-service";

export type { CloneRepositoryInput, CloneRepositoryResult };

const execFileAsync = promisify(execFile);

const DUMMY_REPO_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "dummy-repo",
);

const DEFAULT_BRANCH = "main";

const CODE_STEP_LOOKUP_SOURCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../../../sdks/js/src/push/code-step-lookup.ts",
);

let bundledCodeStepLookup: Promise<string> | undefined;

async function bundleCodeStepLookup(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [CODE_STEP_LOOKUP_SOURCE],
    format: "esm",
    target: "node",
  });
  const [output] = result.outputs;
  if (!result.success || !output) {
    throw new AggregateError(result.logs, "bundling code-step-lookup failed");
  }
  return output.text();
}

/**
 * Stands in for the `@scarn/sdk` a real repo has installed under
 * `.scarn/pipeline-builder/node_modules`: just the `code-step-lookup`
 * subpath the code-step runner imports, bundled from the real source (with
 * the SDK modules it imports) so the container, which sees only the
 * workspace, runs the real lookup.
 */
async function installCodeStepLookup(workspacePath: string): Promise<void> {
  const sdkDir = path.join(
    workspacePath,
    ".scarn",
    "pipeline-builder",
    "node_modules",
    "@scarn",
    "sdk",
  );
  bundledCodeStepLookup ??= bundleCodeStepLookup();
  const transpiled = await bundledCodeStepLookup;
  await mkdir(sdkDir, { recursive: true });
  await writeFile(
    path.join(sdkDir, "package.json"),
    JSON.stringify({
      name: "@scarn/sdk",
      type: "module",
      exports: { "./code-step-lookup": "./code-step-lookup.js" },
    }),
  );
  await writeFile(path.join(sdkDir, "code-step-lookup.js"), transpiled);
}

/**
 * Test double for the production GitCliCloneService. Instead of cloning over
 * the network, it copies the bundled dummy repo fixture into the workspace and
 * initializes a real local git repo (so resolveBranchName and any downstream
 * git expectations are satisfied). No network access required. When given a
 * {@link FakeGitRemote}, the clone's `origin` points at that local bare repo so
 * the work-branch push is real. Sources with Git history are cloned locally
 * instead, preserving their committed main revision across fresh workspaces.
 */
export class FakeGitCloneService implements GitCloneService {
  constructor(
    private readonly sourceRepoDir: string = DUMMY_REPO_DIR,
    private readonly remote?: FakeGitRemote,
    private readonly afterClone?: (workspacePath: string) => Promise<void>,
  ) {}

  async cloneRepository(
    input: CloneRepositoryInput,
  ): Promise<CloneRepositoryResult> {
    const committedSource = existsSync(path.join(this.sourceRepoDir, ".git"));
    if (committedSource) {
      await execFileAsync("git", [
        "clone",
        "--local",
        "--branch",
        DEFAULT_BRANCH,
        this.sourceRepoDir,
        input.workspacePath,
      ]);
      await this.git(input.workspacePath, ["remote", "remove", "origin"]);
    } else {
      await cp(this.sourceRepoDir, input.workspacePath, {
        recursive: true,
        force: true,
      });
      await this.git(input.workspacePath, ["init", "-b", DEFAULT_BRANCH]);
    }
    await this.git(input.workspacePath, [
      "config",
      "user.email",
      "integration@scarn.io",
    ]);
    await this.git(input.workspacePath, [
      "config",
      "user.name",
      "Scarn Integration",
    ]);
    await installCodeStepLookup(input.workspacePath);
    if (!committedSource) {
      await this.git(input.workspacePath, ["add", "-A"]);
      await this.git(input.workspacePath, [
        "commit",
        "--no-gpg-sign",
        "-m",
        "Initial dummy commit",
      ]);
    }

    await this.remote?.attach(input.workspacePath);
    await this.afterClone?.(input.workspacePath);

    return { resolvedBranch: DEFAULT_BRANCH };
  }

  private async git(workspacePath: string, args: string[]): Promise<void> {
    await execFileAsync("git", ["-C", workspacePath, ...args], {
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: "0",
      },
    });
  }
}
