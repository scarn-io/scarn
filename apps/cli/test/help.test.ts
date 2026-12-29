import { describe, expect, test } from "bun:test";
import { runCliInProcess } from "./utils";

const TOP_LEVEL_COMMANDS = [
  "artifacts",
  "auth",
  "automations",
  "connections",
  "files",
  "hello",
  "inbox",
  "init",
  "logs",
  "mcp",
  "report-bug",
  "runs",
  "runtime",
  "pipelines",
  "store",
  "task-runs",
  "tasks",
  "telemetry",
  "work",
  "work-items",
  "worker",
];

const PIPELINES_SUBCOMMANDS = [
  "init",
  "design",
  "studio",
  "push",
  "build",
  "validate",
  "publish",
  "activate",
  "run",
  "show",
];

const HELP_PAGES: string[][] = [
  [],
  ...TOP_LEVEL_COMMANDS.map((command) => [command]),
  ...PIPELINES_SUBCOMMANDS.map((command) => ["pipelines", command]),
];

describe("scarn --help", () => {
  test.each(
    HELP_PAGES.map((path): [string, string[]] => [
      ["scarn", ...path].join(" "),
      path,
    ]),
  )("%s --help", async (_name, path) => {
    const result = await runCliInProcess([...path, "--help"]);

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toMatchSnapshot();
  });
});

function subcommandPaths(help: string): string[][] {
  const commandsSection = help.split(/\n(?:Positionals|Options):\n/)[0] ?? "";
  return [...commandsSection.matchAll(/^ {2}scarn ((?:[a-z][\w-]* ?)+)/gm)].map(
    (match) => (match[1] ?? "").trim().split(" "),
  );
}

describe("scarn flags", () => {
  test("every command's help shows only kebab-case flags", async () => {
    const pending: string[][] = [[]];
    const seen = new Set<string>();
    const camelCaseFlags: string[] = [];

    for (let path = pending.pop(); path !== undefined; path = pending.pop()) {
      const key = path.join(" ");
      if (seen.has(key)) continue;
      seen.add(key);

      const result = await runCliInProcess([...path, "--help"]);
      expect(result.exitCode).toBe(0);
      for (const flag of result.stdout.match(/--[a-z]+[A-Z][\w-]*/g) ?? []) {
        camelCaseFlags.push(`scarn ${key}: ${flag}`);
      }
      pending.push(
        ...subcommandPaths(result.stdout).filter(
          (child) => child.length > path.length,
        ),
      );
    }

    expect(seen.size).toBeGreaterThan(60);
    expect(camelCaseFlags).toEqual([]);
  });
});
