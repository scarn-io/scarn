import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";

// Runs ESLint one workspace at a time instead of `eslint .` in one process.
//
// Type-aware linting (`projectService`) keeps a TypeScript program alive for
// every tsconfig it touches, so a single repo-wide run holds every workspace's
// program in memory at once and exhausts the heap. Separate processes free each
// workspace's programs before the next one starts.
//
// Usage: `bun run lint` / `bun run lint:fix` (extra args are forwarded to
// ESLint). Set LINT_CONCURRENCY to lint more workspaces in parallel.
//
// LINT_WORKSPACES, a comma/whitespace-separated list of repo-relative
// workspace dirs (e.g. `apps/cli,packages/sdks/js`), lints only those and
// skips the repo-root target. `validate` sets it only when no root file
// changed: any non-ignored root file makes it run everything, which leaves
// LINT_WORKSPACES unset.

const repoRoot = path.resolve(__dirname, "..");
const workspaceParents = ["apps", "packages", "packages/sdks"];
const cacheDir = path.join(repoRoot, "node_modules/.cache/eslint");
const eslintBin = path.join(repoRoot, "node_modules/.bin/eslint");
const forwardedArgs = process.argv.slice(2);
const concurrency = Math.max(1, Number(process.env["LINT_CONCURRENCY"] ?? 1));

type LintTarget = { name: string; args: string[] };

const listWorkspaces = (): string[] =>
  workspaceParents.flatMap((parent) =>
    readdirSync(path.join(repoRoot, parent))
      .map((entry) => path.join(parent, entry))
      .filter(
        (dir) =>
          statSync(path.join(repoRoot, dir)).isDirectory() &&
          existsSync(path.join(repoRoot, dir, "package.json")),
      ),
  );

const onlyWorkspaces = (process.env["LINT_WORKSPACES"] ?? "")
  .split(/[,\s]+/u)
  .map((dir) => dir.trim().replace(/\/+$/u, ""))
  .filter((dir) => dir.length > 0);

const allTargets = (): LintTarget[] => [
  ...listWorkspaces().map((dir) => ({ name: dir, args: [dir] })),
  {
    name: "(repo root)",
    args: [
      ".",
      ...workspaceParents.flatMap((parent) => [
        "--ignore-pattern",
        `${parent}/**`,
      ]),
    ],
  },
];

const buildTargets = (): LintTarget[] => {
  if (onlyWorkspaces.length === 0) {
    return allTargets();
  }
  const known = new Set(listWorkspaces());
  const unknown = onlyWorkspaces.filter((dir) => !known.has(dir));
  if (unknown.length > 0) {
    throw new Error(`LINT_WORKSPACES: not a workspace: ${unknown.join(", ")}`);
  }
  console.log(`Linting only (LINT_WORKSPACES): ${onlyWorkspaces.join(", ")}`);
  return onlyWorkspaces.map((dir) => ({ name: dir, args: [dir] }));
};

const runEslint = (target: LintTarget): Promise<number> => {
  const cacheFile = path.join(
    cacheDir,
    target.name.replace(/[^a-z0-9]+/gi, "_"),
  );
  return new Promise((resolve) => {
    const child = spawn(
      eslintBin,
      [
        ...target.args,
        "--cache",
        "--cache-location",
        cacheFile,
        "--no-error-on-unmatched-pattern",
        ...forwardedArgs,
      ],
      {
        cwd: repoRoot,
        stdio: "inherit",
        env: {
          ...process.env,
          NODE_OPTIONS: "--max-old-space-size=8192",
        },
      },
    );
    child.on("close", (code) => {
      resolve(code ?? 1);
    });
  });
};

const main = async (): Promise<void> => {
  mkdirSync(cacheDir, { recursive: true });
  rmSync(path.join(repoRoot, ".eslintcache"), { force: true });

  const queue = buildTargets();
  const failed: string[] = [];

  const worker = async (): Promise<void> => {
    for (let target = queue.shift(); target; target = queue.shift()) {
      console.log(`\n▶ eslint ${target.name}`);
      const exitCode = await runEslint(target);
      if (exitCode !== 0) failed.push(target.name);
    }
  };

  await Promise.all(Array.from({ length: concurrency }, worker));

  if (failed.length > 0) {
    console.error(`\nLint failed in: ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log("\nLint passed.");
};

await main();
