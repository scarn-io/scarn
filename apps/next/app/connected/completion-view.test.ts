import { describe, expect, test } from "bun:test";
import { CONNECTORS } from "@scarn/sdk/connectors";
import { completionView } from "./completion-view";

const backTo = "/alice/project/settings/connections";
const custom = "custom-019a0000-0000-7000-8000-000000000001";

describe("connection completion receipt", () => {
  for (const connector of Object.values(CONNECTORS)) {
    test(`${connector.id} has a truthful successful receipt`, () => {
      const view = completionView({
        service: connector.id,
        status: "ok",
        backTo,
      });
      expect(view.message).toContain(connector.label);
      expect(view.message).toContain("sign-in completed");
      expect(view.backTo).toBe(
        `${backTo}?service=${connector.id === "atlassian" ? "jira" : connector.id}`,
      );
    });
  }

  test("custom MCP approval asks the user to return and confirm, not claim ready", () => {
    const view = completionView({ service: custom, status: "pending", backTo });
    expect(view.message).toContain("Your custom MCP server");
    expect(view.message).toContain("confirm the connection");
    expect(view.message).not.toContain("connected successfully");
    expect(view.backTo).toBe(`${backTo}?service=${custom}`);
    expect(completionView({ service: custom, status: "ok" }).message).toContain(
      "sign-in completed",
    );
  });

  test("unknown providers preserve truthful outcomes without reflecting names", () => {
    for (const service of [
      "token-secret",
      "__proto__",
      "constructor",
      "custom-bad",
    ]) {
      const view = completionView({ service, status: "ok", backTo });
      expect(view.message).toContain("The service sign-in completed");
      expect(view.message).not.toContain(service);
      expect(view.backTo).toBe(`${backTo}?service=mcp`);
    }
  });

  test("handles no-repository installs, cancellation, pending and failures", () => {
    expect(
      completionView({
        service: "github-app",
        status: "error",
        reason: "no_repositories",
      }).message,
    ).toContain("no repositories were selected");
    expect(
      completionView({ service: "slack", status: "error", reason: "cancelled" })
        .message,
    ).toContain("Slack sign-in was cancelled");
    expect(
      completionView({ service: "notion", status: "pending" }).message,
    ).toContain("awaiting confirmation");
    for (const status of [undefined, "error", "token-secret"]) {
      expect(
        completionView({ service: "notion", status, reason: "sensitive-error" })
          .message,
      ).toContain("couldn't complete this connection");
    }
    expect(
      completionView({
        service: "linear",
        status: "ok",
        reason: "no_repositories",
      }).message,
    ).toContain("sign-in completed");
  });

  test("duplicate parameters are not trusted", () => {
    const view = completionView({
      service: ["github", "slack"],
      status: ["ok", "error"],
      backTo: [backTo, "//evil.example"],
      reason: ["cancelled"],
    });
    expect(view.message).toContain("couldn't complete");
    expect(view.backTo).toBe("/dashboard");
  });

  for (const unsafe of [
    undefined,
    "",
    "https://evil.example/settings/connections",
    "//evil.example/settings/connections",
    "/\\evil.example/settings/connections",
    "/alice/project/settings",
    "/login",
    "/settings/connections\n",
    "/settings/connections\u007f",
    `/${"a".repeat(2050)}/settings/connections`,
  ]) {
    test(`rejects unsafe return path ${String(unsafe).slice(0, 80)}`, () => {
      expect(completionView({ service: "github", backTo: unsafe }).backTo).toBe(
        "/dashboard",
      );
    });
  }

  test("rebuilds only the service query and drops callback secrets and fragments", () => {
    expect(
      completionView({
        service: "jira",
        status: "pending",
        backTo: `${backTo}?code=secret&service=github&error=private#token`,
      }).backTo,
    ).toBe(`${backTo}?service=jira`);
    expect(
      completionView({ service: "bitbucket", backTo: "/settings/connections" })
        .backTo,
    ).toBe("/settings/connections?service=bitbucket");
  });
});
