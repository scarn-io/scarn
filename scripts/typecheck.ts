/**
 * Builds the `declarations` other workspaces typecheck against, then runs every
 * workspace's `typecheck` script. Declarations build in stages (identity, core
 * and containers; then api; then opencode-plugin). `next`, `core`, `docs` and
 * `landing` typecheck one at a time after the rest, which run in parallel.
 *
 * With no list (`bun typecheck`, CI) everything is checked. `validate` sets
 * TYPECHECK_WORKSPACES to a comma/whitespace-separated list of repo-relative
 * workspace dirs (e.g. `apps/cli,packages/sdks/js`); then only those
 * workspaces are typechecked, and only the declarations they (transitively)
 * depend on are built. Names below that aren't workspaces in this checkout are
 * skipped, so the script also works in the public mirror.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readWorkspacePackages } from "./workspace-graph";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const declarationStages = [
  ["@scarn/identity", "@scarn/core", "@scarn/containers"],
  ["@scarn/api"],
  ["@scarn/opencode-plugin"],
];
const sequentialTypecheck = [
  "@scarn/next",
  "@scarn/core",
  "scarn-docs",
  "@scarn/landing",
];

const parseList = (value: string | undefined): string[] | undefined => {
  const entries = (value ?? "")
    .split(/[,\s]+/u)
    .map((entry) => entry.trim().replace(/\/+$/u, ""))
    .filter((entry) => entry.length > 0);
  return entries.length > 0 ? entries : undefined;
};

const filterArgs = (names: string[]): string[] =>
  names.flatMap((name) => ["--filter", name]);

const run = (args: string[]): Promise<number> =>
  new Promise((resolve) => {
    console.log(`$ bun ${args.join(" ")}`);
    const child = spawn("bun", args, { cwd: repoRoot, stdio: "inherit" });
    child.once("exit", (code, signal) => {
      resolve(signal ? 1 : (code ?? 1));
    });
  });

const hasScript = (dir: string, script: string): boolean => {
  const manifest = JSON.parse(
    readFileSync(path.join(repoRoot, dir, "package.json"), "utf8"),
  ) as { scripts?: Record<string, string> };
  return typeof manifest.scripts?.[script] === "string";
};

type Plan = { label: string; args: string[] }[];

const planFull = (packages: Set<string>): Plan => {
  const steps: Plan = [];
  for (const stage of declarationStages) {
    const names = stage.filter((name) => packages.has(name));
    if (names.length > 0) {
      steps.push({
        label: "declarations",
        args: ["run", ...filterArgs(names), "declarations"],
      });
    }
  }
  steps.push({
    label: "typecheck",
    args: [
      "run",
      ...filterArgs([
        "*",
        ...sequentialTypecheck
          .filter((name) => packages.has(name))
          .map((name) => `!${name}`),
      ]),
      "typecheck",
    ],
  });
  const sequential = sequentialTypecheck.filter((name) => packages.has(name));
  if (sequential.length > 0) {
    steps.push({
      label: "typecheck (sequential)",
      args: ["run", ...filterArgs(sequential), "--sequential", "typecheck"],
    });
  }
  return steps;
};

const planPartial = (dirs: string[]): Plan => {
  const packages = readWorkspacePackages(repoRoot);
  const nameByDir = new Map(
    [...packages].map(([name, pkg]) => [pkg.dir, name] as const),
  );
  const unknown = dirs.filter((dir) => !nameByDir.has(dir));
  if (unknown.length > 0) {
    throw new Error(
      `TYPECHECK_WORKSPACES: not a workspace: ${unknown.join(", ")}`,
    );
  }
  const affected = dirs.map((dir) => nameByDir.get(dir)!);

  const needed = new Set<string>();
  const queue = [...affected];
  for (let name = queue.shift(); name; name = queue.shift()) {
    const pkg = packages.get(name);
    if (!pkg || needed.has(name)) {
      continue;
    }
    needed.add(name);
    queue.push(...pkg.dependencies, ...pkg.devDependencies);
  }

  const steps: Plan = [];
  for (const stage of declarationStages) {
    const names = stage.filter((name) => needed.has(name));
    if (names.length > 0) {
      steps.push({
        label: "declarations",
        args: ["run", ...filterArgs(names), "declarations"],
      });
    }
  }
  const checked = affected.filter((name) =>
    hasScript(packages.get(name)!.dir, "typecheck"),
  );
  const parallel = checked.filter(
    (name) => !sequentialTypecheck.includes(name),
  );
  if (parallel.length > 0) {
    steps.push({
      label: "typecheck",
      args: ["run", ...filterArgs(parallel), "typecheck"],
    });
  }
  const sequential = sequentialTypecheck.filter((name) =>
    checked.includes(name),
  );
  if (sequential.length > 0) {
    steps.push({
      label: "typecheck (sequential)",
      args: ["run", ...filterArgs(sequential), "--sequential", "typecheck"],
    });
  }
  return steps;
};

const main = async (): Promise<void> => {
  const dirs = parseList(process.env["TYPECHECK_WORKSPACES"]);
  const steps = dirs
    ? planPartial(dirs)
    : planFull(new Set(readWorkspacePackages(repoRoot).keys()));
  for (const step of steps) {
    const exitCode = await run(step.args);
    if (exitCode !== 0) {
      console.error(`\n${step.label} failed.`);
      process.exit(exitCode);
    }
  }
};

await main();
