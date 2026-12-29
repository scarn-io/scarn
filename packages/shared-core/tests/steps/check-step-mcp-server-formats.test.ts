import { describe, expect, test } from "bun:test";
import type { StepDefinitionSpec } from "@scarn/sdk/steps";
import { checkStepMcpServerFormats } from "../../src/steps/check-step-mcp-server-formats";

const step = (
  key: string,
  opencodeMcpJson: Record<string, unknown> | null,
): StepDefinitionSpec =>
  ({ key, opencodeMcpJson }) as unknown as StepDefinitionSpec;

describe("checkStepMcpServerFormats", () => {
  test("accepts valid servers and a step without any", () => {
    expect(
      checkStepMcpServerFormats([
        step("ok", {
          db: { type: "ref" },
          files: {
            type: "local",
            command: ["npx", "mcp"],
            environment: { TOKEN: "{env:TOKEN}" },
          },
          api: {
            type: "remote",
            url: "https://mcp.acme.test/mcp",
            headers: { Authorization: "Basic {basic:USER:PASS}" },
          },
        }),
        step("none", null),
      ]),
    ).toEqual([]);
  });

  test("names the step, the server and the field of a plaintext value", () => {
    const issues = checkStepMcpServerFormats([
      step("leaky", {
        api: {
          type: "remote",
          url: "https://mcp.acme.test/mcp",
          headers: { Authorization: "Bearer sk-live" },
        },
      }),
    ]);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ check: "mcp-server", severity: "error" });
    expect(issues[0]?.message).toMatch(
      /^Step "leaky" MCP server "api" headers\.Authorization: .*plaintext/,
    );
  });

  test("reports a malformed entry and what auth excludes", () => {
    const issues = checkStepMcpServerFormats([
      step("bad", {
        old: { type: "local", command: ["x"], enabled: true },
        notion: {
          type: "remote",
          url: "https://mcp.notion.com/mcp",
          auth: { connection: "notion" },
          oauth: false,
        },
      }),
    ]);
    expect(issues).toHaveLength(2);
    expect(issues[0]?.message).toMatch(/^Step "bad" MCP server "old"/);
    expect(issues[1]?.message).toMatch(
      /^Step "bad" MCP server "notion" oauth: must be absent when auth is set/,
    );
  });
});
