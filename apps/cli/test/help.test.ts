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
