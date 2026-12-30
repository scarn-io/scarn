/**
 * The `github-app` catalog connector: GitHub's REST API as the project's App
 * installation. Every operation is repo-scoped and names the one App
 * permission it needs; none needs `contents: write`.
 */
import { describe, expect, expectTypeOf, test } from "bun:test";
import { GITHUB_AUTOMATION_EVENTS } from "../src/automations/events";
import {
  connectorById,
  connectorConfigProblems,
  githubApp,
  githubAppConnector,
  githubAppOperationPermission,
  githubAppOperationPermissions,
  httpOperationsProblems,
  httpOperationsWarnings,
  httpOperationTool,
  type HttpOperation,
} from "../src/connectors";

const operations: readonly HttpOperation[] =
  githubAppConnector.backend.type === "http-api"
    ? githubAppConnector.backend.operations
    : [];

describe("the github-app connector", () => {
  test("is an Http.api connector on api.github.com signed in by the App", () => {
    expect(githubApp).toBe(githubAppConnector);
    expect(connectorById("github-app")).toBe(githubAppConnector);
    expect(githubAppConnector.label).toBe("GitHub App");
    expect(githubAppConnector.backend).toMatchObject({
      type: "http-api",
      baseUrl: "https://api.github.com",
    });
    expect(githubAppConnector.auth).toEqual({ app: { type: "githubApp" } });
    const connector = connectorById("github-app");
    if (connector === undefined) throw new Error("expected github-app");
    expect(connectorConfigProblems(connector)).toEqual([]);
  });

  test("offers 27 operations, under the warning threshold", () => {
    expect(operations).toHaveLength(27);
    expect(httpOperationsWarnings(operations)).toEqual([]);
  });

  test("its operations have no problems", () => {
    expect(httpOperationsProblems(operations)).toEqual([]);
  });

  test("every path starts with /repos/{owner}/{repo}/", () => {
    for (const operation of operations) {
      expect(operation.path, operation.name).toStartWith(
        "/repos/{owner}/{repo}/",
      );
    }
  });

  test("every operation has exactly one permission, and every permission an operation", () => {
    expect(Object.keys(githubAppOperationPermissions).sort()).toEqual(
      operations.map((operation) => operation.name).sort(),
    );
    for (const operation of operations) {
      const permission = githubAppOperationPermission(operation.name);
      expect(Object.keys(permission ?? {}), operation.name).toHaveLength(1);
    }
    expect(githubAppOperationPermission("toString")).toBeUndefined();
  });

  test("reads need read and writes need write", () => {
    for (const operation of operations) {
      const [level] = Object.values(
        githubAppOperationPermission(operation.name) ?? {},
      );
      expect({ name: operation.name, level }).toEqual({
        name: operation.name,
        level: operation.method === "GET" ? "read" : "write",
      });
    }
  });

  test("no operation needs contents: write", () => {
    for (const permission of Object.values(githubAppOperationPermissions)) {
      expect(permission).not.toEqual({ contents: "write" });
    }
  });

  test("takes path params by name and the JSON body under body", () => {
    const comment = operations.find(
      (operation) => operation.name === "create_issue_comment",
    );
    if (comment === undefined) throw new Error("expected create_issue_comment");
    expect(httpOperationTool(comment).inputSchema).toMatchObject({
      required: ["owner", "repo", "issue_number", "body"],
      properties: {
        body: { type: "object", required: ["body"] },
      },
    });
    expect(githubApp.tools.createIssueComment.tool.name).toBe(
      "create_issue_comment",
    );
  });

  test("declares every GitHub automation event, keyed by its short name", () => {
    expect(githubApp.events.check_suite).toBe(
      "integrations.github.check_suite",
    );
    expectTypeOf(
      githubApp.events.check_suite,
    ).toEqualTypeOf<"integrations.github.check_suite">();
    expect(githubApp.events.check_run).toBe("integrations.github.check_run");
    expectTypeOf(
      githubApp.events.check_run,
    ).toEqualTypeOf<"integrations.github.check_run">();
    expectTypeOf(
      githubApp.events.issues,
    ).toEqualTypeOf<"integrations.github.issues">();
    expect(Object.values(githubApp.events).sort()).toEqual(
      [...GITHUB_AUTOMATION_EVENTS].sort(),
    );
    for (const [name, event] of Object.entries(githubApp.events)) {
      expect<string>(event).toBe(`integrations.github.${name}`);
    }
  });
});
