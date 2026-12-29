import { describe, expect, test } from "bun:test";
import { plaintextMcpValueIssues } from "../../src/steps/mcp-env-placeholders";
import { openCodeMcpServerConfigSchema } from "../../src/steps/opencode-mcp";

const messages = (entry: object): string[] => {
  const result = openCodeMcpServerConfigSchema.safeParse(entry);
  return result.success
    ? []
    : result.error.issues.map(
        (issue) => `${issue.path.map(String).join(".")}: ${issue.message}`,
      );
};

describe("the MCP server format", () => {
  test("an authored entry can't carry machine keys without auth", () => {
    expect(
      messages({
        type: "remote",
        url: "https://mcp.vendor.test/mcp",
        machineKeys: [
          {
            method: "token",
            url: "https://mcp.vendor.test/mcp",
            headers: {},
            envNames: { token: "VENDOR_TOKEN" },
          },
        ],
      }),
    ).not.toEqual([]);
  });

  test("auth excludes headers, oauth and workerVars", () => {
    const found = messages({
      type: "remote",
      url: "https://mcp.notion.com/mcp",
      auth: { connection: "notion" },
      headers: { A: "{env:A}" },
      oauth: false,
    });
    expect(found).toHaveLength(2);
    expect(found[0]).toMatch(/^headers: must be absent when auth is set/);
    expect(found[1]).toMatch(/^oauth: must be absent when auth is set/);
  });

  test("{basic:…} only reaches a remote server's headers", () => {
    expect(
      messages({
        type: "remote",
        url: "https://x.test",
        headers: { Authorization: "Basic {basic:U:P}" },
      }),
    ).toEqual([]);
    expect(
      messages({
        type: "local",
        command: ["x"],
        environment: { A: "{basic:U:P}" },
      }),
    ).not.toEqual([]);
  });

  test("plaintext environment and headers values are reported by path", () => {
    expect(
      plaintextMcpValueIssues({
        type: "local",
        environment: { OK: "{env:OK}", BAD: "literal" },
      }),
    ).toEqual([
      {
        path: ["environment", "BAD"],
        message:
          "must be written as {env:VAR}; a literal environment value would be stored in plaintext",
      },
    ]);
    expect(
      plaintextMcpValueIssues({
        type: "remote",
        headers: { Authorization: "Bearer {env:TOKEN}" },
      }),
    ).toEqual([]);
    expect(plaintextMcpValueIssues({ type: "ref" })).toEqual([]);
  });
});
