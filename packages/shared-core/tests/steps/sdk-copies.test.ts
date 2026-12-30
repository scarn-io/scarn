import { describe, expect, test } from "bun:test";
import {
  describeBaseBranchEnvProblem as describeBaseBranchEnvProblemCopy,
  findBaseBranchEnvProblems as findBaseBranchEnvProblemsCopy,
  type BaseBranchEnvVar as BaseBranchEnvVarCopy,
} from "../../../sdks/js/src/steps/base-branch-env";
import * as mcpFieldsCopy from "../../../sdks/js/src/steps/mcp-server-fields";
import {
  collectEnvPlaceholderNames,
  containsBasicPlaceholder,
  type EnvPlaceholderSource,
} from "../../src/steps/mcp-env-placeholders";
import {
  mcpConnectionAuthSchema,
  openCodeMcpLocalConfigSchema,
  openCodeMcpProtocolSchema,
  openCodeMcpRefConfigSchema,
  openCodeMcpRemoteConfigSchema,
  openCodeMcpTimeoutSchema,
  refConnectionAuthIssues,
  remoteConnectionAuthIssues,
} from "../../src/steps/opencode-mcp";
import {
  describeBaseBranchEnvProblem,
  findBaseBranchEnvProblems,
  type BaseBranchEnvVar,
} from "../../src/steps/repo-base-branch-env";

/**
 * The SDK keeps an internal copy of the base branch env-token check (it
 * checks `{{env.X}}` against the step's environment at define time).
 */
describe("SDK base branch env copy", () => {
  const vars: BaseBranchEnvVar[] & BaseBranchEnvVarCopy[] = [
    { name: "TICKET", source: "inherit", secret: false },
    { name: "HIDDEN", source: "inherit", secret: true },
    { name: "LOUD", source: "value", secret: true },
    { name: "MODE", source: "value", secret: false },
    { name: "TOKEN", source: "secret" },
  ];
  const cases: string[] = [
    "main",
    "{{env.TICKET}}",
    "b/{{env.TICKET}}-{{env.MODE}}",
    "{{env.NOPE}}-{{env.TICKET}}-{{env.HIDDEN}}-{{env.LOUD}}-{{env.TOKEN}}",
    "{{ env.TICKET }}",
    "{{ env.NOPE }}",
    "{{env}}",
    "{{env.A.B}}",
    "{{input.x}}/{{input.y}}",
    "{{result.branch}}",
    "{{workItem.platformKey}}",
    "unterminated {{env.X",
  ];

  test.each(cases)("checks %j the same way", (baseBranch) => {
    const original = findBaseBranchEnvProblems(baseBranch, vars);
    const copy = findBaseBranchEnvProblemsCopy(baseBranch, vars);
    expect(copy).toEqual(original);
    expect(
      copy.map((problem) => describeBaseBranchEnvProblemCopy(problem)),
    ).toEqual(original.map((problem) => describeBaseBranchEnvProblem(problem)));
  });
});

/**
 * The SDK keeps an internal copy of the MCP server fields a connector
 * backend takes, the `auth` rules and the placeholder helpers (it checks a
 * backend's fields when the builder is called).
 */
describe("SDK MCP server fields copy", () => {
  type Parser = { safeParse: (value: object | string | number) => object };
  const sameParse = (
    original: Parser,
    copy: Parser,
    value: object | string | number,
  ) => {
    const a = original.safeParse(value) as { success: boolean; data?: object };
    const b = copy.safeParse(value) as { success: boolean; data?: object };
    expect(b.success).toBe(a.success);
    expect(b.data).toEqual(a.data);
  };

  const shared: Record<string, unknown>[] = [
    {},
    { disabled: true, codemode: false },
    { timeout: { startup: 1, catalog: 2, execution: 3 } },
    { timeout: { startup: 0 } },
    { timeout: { startup: 1.5 } },
    { timeout: { other: 1 } },
    { protocol: "auto" },
    { protocol: "2026-07-28" },
    { protocol: "v3" },
    { bogus: 1 },
  ];

  test.each(shared)("parses local %j the same way", (fields) => {
    for (const base of [
      { type: "local", command: ["npx", "mcp"] },
      { type: "local", command: [] },
      { type: "local", command: ["  "], cwd: "/x" },
      { type: "local", command: ["x"], environment: { A: "{env:A}" } },
    ]) {
      sameParse(
        openCodeMcpLocalConfigSchema,
        mcpFieldsCopy.mcpLocalFieldsCopySchema,
        { ...base, ...fields },
      );
    }
  });

  test.each(shared)("parses remote %j the same way", (fields) => {
    for (const base of [
      { type: "remote", url: "https://x.test/mcp" },
      { type: "remote", url: "https://x", headers: { A: "Bearer {env:T}" } },
      { type: "remote", url: "https://x", oauth: false },
      { type: "remote", url: "https://x", oauth: { client_id: "a" } },
      { type: "remote", url: "https://x", oauth: { clientId: "a" } },
      { type: "remote", url: "https://x", oauth: { callback_port: 0 } },
      { type: "remote" },
    ]) {
      sameParse(
        openCodeMcpRemoteConfigSchema,
        mcpFieldsCopy.mcpRemoteFieldsCopySchema,
        { ...base, ...fields },
      );
    }
  });

  test.each(shared)("parses ref %j the same way", (fields) => {
    for (const base of [
      { type: "ref" },
      { type: "ref", name: "postgres" },
      { type: "ref", name: " " },
      { type: "ref", auth: { connection: "notion" } },
      { type: "ref", auth: { connection: "Not Kebab" } },
    ]) {
      sameParse(
        openCodeMcpRefConfigSchema.omit({ workerVars: true }),
        mcpFieldsCopy.mcpRefFieldsCopySchema,
        { ...base, ...fields },
      );
    }
  });

  test.each([1, { startup: 1 }, { startup: -1 }])(
    "parses timeout %j the same way",
    (value) => {
      sameParse(
        openCodeMcpTimeoutSchema,
        mcpFieldsCopy.mcpTimeoutCopySchema,
        value,
      );
    },
  );

  test.each(["legacy", "auto", "2026-07-28", "other", 1])(
    "parses protocol %j the same way",
    (value) => {
      sameParse(
        openCodeMcpProtocolSchema,
        mcpFieldsCopy.mcpProtocolCopySchema,
        value,
      );
    },
  );

  test.each([
    { connection: "notion" },
    { connection: "a-b-1" },
    { connection: "Notion" },
    { connection: "" },
    { connection: "notion", extra: 1 },
    {},
  ])("parses auth %j the same way", (value) => {
    sameParse(
      mcpConnectionAuthSchema,
      mcpFieldsCopy.mcpConnectionAuthCopySchema,
      value,
    );
  });

  const auth = { connection: "notion" };
  test.each([
    { url: "https://mcp.notion.com/mcp" },
    { url: "https://mcp.notion.com/mcp", auth },
    { url: "https://mcp.notion.com/mcp?x=1", auth },
    { url: "https://u:p@mcp.notion.com/mcp", auth },
    { url: "ftp://mcp.notion.com", auth },
    { url: "not a url", auth },
    { url: "https://x.test", auth, headers: {}, oauth: false },
    { url: "https://x.test", auth, workerVars: [] },
  ])("reports remote auth issues for %j the same way", (entry) => {
    expect(mcpFieldsCopy.remoteConnectionAuthIssues(entry)).toEqual(
      remoteConnectionAuthIssues(entry),
    );
  });

  test.each([{}, { auth }, { auth, workerVars: [] }, { workerVars: [] }])(
    "reports ref auth issues for %j the same way",
    (entry) => {
      expect(mcpFieldsCopy.refConnectionAuthIssues(entry)).toEqual(
        refConnectionAuthIssues(entry),
      );
    },
  );

  const sources: EnvPlaceholderSource[] = [
    "plain",
    "{env:TOKEN}",
    "Bearer {env:TOKEN} {env:A_B}",
    "{env:lower} {env:1BAD} {env:}",
    "Basic {basic:EMAIL:TOKEN}",
    "{basic::TOKEN} {basic:EMAIL:}",
    "{basic:",
    { headers: { A: "{env:X}", B: ["{basic:U:P}", 1, null] } },
    [true, undefined, { deep: { deeper: "{env:DEEP}" } }],
  ];

  test.each(sources)("reads placeholders in %j the same way", (value) => {
    expect(mcpFieldsCopy.collectEnvPlaceholderNames(value)).toEqual(
      collectEnvPlaceholderNames(value),
    );
    expect(mcpFieldsCopy.containsBasicPlaceholder(value)).toBe(
      containsBasicPlaceholder(value),
    );
  });
});
