import { describe, expect, test } from "bun:test";
import {
  environmentExportName,
  environmentSnippet,
  runtimeSnippet,
  varSnippet,
} from "./environment-snippet";

describe("runtimeSnippet", () => {
  test("renders an image by ref", () => {
    expect(runtimeSnippet({ kind: "image", ref: "ghcr.io/acme/ci:1" })).toBe(
      'Runtime.image("ghcr.io/acme/ci:1")',
    );
  });

  test("renders a managed runtime by its factory", () => {
    expect(runtimeSnippet({ kind: "managed", id: "bun1" })).toBe(
      "Runtime.managed.bun1()",
    );
  });

  test("renders the repo devcontainer without options", () => {
    expect(runtimeSnippet({ kind: "devcontainer" })).toBe(
      "Runtime.devcontainer()",
    );
  });

  test("renders a devcontainer config path", () => {
    expect(
      runtimeSnippet({
        kind: "devcontainer",
        config: ".devcontainer/frontend/devcontainer.json",
      }),
    ).toBe(
      'Runtime.devcontainer({ config: ".devcontainer/frontend/devcontainer.json" })',
    );
  });

  test("renders the host", () => {
    expect(runtimeSnippet({ kind: "host" })).toBe("Runtime.host()");
  });
});

describe("varSnippet", () => {
  test("renders a plain value as a string", () => {
    expect(
      varSnippet({
        name: "LOG_LEVEL",
        source: "value",
        value: 'debug "verbose"',
        secret: false,
        applies: "agent",
      }),
    ).toBe('"debug \\"verbose\\""');
  });

  test("renders a static value on a secret-looking name with unsafeAllowStatic", () => {
    expect(
      varSnippet({
        name: "API_TOKEN_URL",
        source: "value",
        value: "https://example.com",
        secret: false,
        applies: "agent",
      }),
    ).toBe(
      'Env.value({ value: "https://example.com", unsafeAllowStatic: true })',
    );
  });

  test("renders an inherited variable", () => {
    expect(
      varSnippet({
        name: "HOME_DIR",
        source: "inherit",
        from: "HOME_DIR",
        secret: false,
        optional: false,
        applies: "agent",
      }),
    ).toBe("Env.inherit()");
  });

  test("renders an inherited secret", () => {
    expect(
      varSnippet({
        name: "SERVICE_TOKEN",
        source: "inherit",
        from: "SERVICE_TOKEN",
        secret: true,
        optional: false,
        applies: "agent",
      }),
    ).toBe("Env.inherit({ secret: true })");
  });

  test("renders an inherited variable's options", () => {
    expect(
      varSnippet({
        name: "REGION",
        source: "inherit",
        from: "AWS_REGION",
        secret: false,
        optional: true,
        default: "us-east-1",
        applies: "setup",
      }),
    ).toBe(
      'Env.inherit({ from: "AWS_REGION", optional: true, default: "us-east-1", applies: "setup" })',
    );
  });

  test("renders a Scarn secret by its secret name", () => {
    expect(
      varSnippet({
        name: "GH_TOKEN",
        source: "secret",
        secretName: "github-token",
        applies: "agent",
      }),
    ).toBe('Env.secret("github-token")');
  });
});

describe("environmentExportName", () => {
  test("camel-cases the environment name", () => {
    expect(environmentExportName("review-tools")).toBe("reviewTools");
    expect(environmentExportName("1-ci")).toBe("env1Ci");
  });
});

describe("environmentSnippet", () => {
  test("renders a full defineEnvironment call with its imports", () => {
    expect(
      environmentSnippet({
        name: "review-tools",
        content: {
          description: "Shared review tools",
          runtime: { kind: "managed", id: "bun1" },
          vars: [
            {
              name: "SERVICE_TOKEN",
              source: "inherit",
              from: "SERVICE_TOKEN",
              secret: true,
              optional: false,
              applies: "agent",
            },
            {
              name: "LOG_LEVEL",
              source: "value",
              value: "debug",
              secret: false,
              applies: "agent",
            },
          ],
        },
      }),
    ).toBe(
      [
        'import { defineEnvironment, Env, Runtime } from "@scarn/sdk/definitions/environments";',
        "",
        "export const reviewTools = defineEnvironment({",
        '  name: "review-tools",',
        '  description: "Shared review tools",',
        "  runtime: Runtime.managed.bun1(),",
        "  vars: {",
        "    SERVICE_TOKEN: Env.inherit({ secret: true }),",
        '    LOG_LEVEL: "debug",',
        "  },",
        "});",
      ].join("\n"),
    );
  });

  test("leaves out the runtime and vars when there are none", () => {
    expect(environmentSnippet({ name: "plain", content: {} })).toBe(
      [
        'import { defineEnvironment } from "@scarn/sdk/definitions/environments";',
        "",
        "export const plain = defineEnvironment({",
        '  name: "plain",',
        "});",
      ].join("\n"),
    );
  });
});
