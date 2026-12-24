import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render } from "@testing-library/react";
import type { StepDefinitionContract } from "@scarn/api/frontend-contracts";
import { makeStep, setupDom } from "./step-detail-test-helpers";

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      projects: () => ({
        "mcp-connections": {
          get: () => Promise.resolve({ data: [], error: null }),
        },
      }),
    },
  }),
}));

const { StepDetailDialog } = await import("./step-detail-dialog");

const toolStep = makeStep({
  key: "create-issue",
  name: "Create issue",
  kind: "mcp_tool",
  prompt: null,
  healthChecksJson: null,
  toolCallJson: {
    server: "linear",
    tool: "create_issue",
    argsTemplate: { title: { $input: "title" } },
    toolSchemas: {
      input: { type: "object", properties: { title: { type: "string" } } },
      output: null,
    },
  },
  resultSchemaJson: { type: "object", properties: { id: { type: "string" } } },
});

const codeStep = makeStep({
  key: "sync-db",
  name: "Sync DB",
  kind: "code",
  prompt: null,
  entrypointJson: { sourceFile: "steps/sync-db.ts" },
  environment: {
    kind: "inline",
    runtime: { kind: "managed", id: "bun1" },
    envJson: null,
  },
  opencodeMcpJson: {
    db: { type: "local", command: ["db-mcp", "--readonly"] },
  },
  healthChecksJson: [
    {
      kind: "tool",
      name: "db.ping",
      tool: "ping",
      mcp: "db",
      severity: "required",
      timeoutSeconds: 15,
      serialGroup: "db",
    },
  ],
});

function renderDetail(step: StepDefinitionContract) {
  return render(<StepDetailDialog open step={step} onClose={() => {}} />);
}

function expectNoEditing(view: ReturnType<typeof render>) {
  expect(view.baseElement.querySelector("form")).toBeNull();
  expect(view.baseElement.querySelector("input, textarea")).toBeNull();
  expect(
    view.queryByRole("button", { name: /Save|Create|Edit|Delete/ }),
  ).toBeNull();
  expect(view.getByRole("button", { name: "Close" })).toBeTruthy();
}

describe("StepDetailDialog", () => {
  beforeEach(() => {
    setupDom();
  });

  afterEach(() => {
    cleanup();
  });

  test("shows an agent step's server version, prompt and provenance read-only", () => {
    const view = renderDetail(
      makeStep({
        version: 7,
        origin: "push",
        gitCommit: "abc1234",
        gitBranch: "main",
      }),
    );

    expect(view.getByText("7")).toBeTruthy();
    expect(view.getByText("browser-repro")).toBeTruthy();
    expect(view.getByLabelText("Agent prompt").textContent).toContain(
      "Open the app.",
    );
    expect(view.getByText("abc1234")).toBeTruthy();
    expect(view.getByText("main")).toBeTruthy();
    expect(view.getByText("scarn pipelines push")).toBeTruthy();
    expectNoEditing(view);
  });

  test("shows an MCP tool step's tool call read-only", () => {
    const view = renderDetail(toolStep);

    expect(view.getByText("linear")).toBeTruthy();
    expect(view.getByText("create_issue")).toBeTruthy();
    expect(view.getByLabelText("Args template").textContent).toContain(
      '"$input": "title"',
    );
    expect(view.getByText("The tool declares no output schema.")).toBeTruthy();
    expect(view.getByText("scarn mcp pull")).toBeTruthy();
    expect(view.queryByLabelText("Agent prompt")).toBeNull();
    expectNoEditing(view);
  });

  test("shows an image runtime with its reference", () => {
    const view = renderDetail(
      makeStep({
        environment: {
          kind: "inline",
          runtime: { kind: "image", ref: "ghcr.io/acme/agent:1" },
          envJson: null,
        },
      }),
    );

    expect(view.getByText("Image: ghcr.io/acme/agent:1")).toBeTruthy();
  });

  test("shows a code step's entrypoint, runtime and MCP servers", () => {
    const view = renderDetail(codeStep);

    expect(view.getByText("steps/sync-db.ts")).toBeTruthy();
    expect(view.getByText("Managed: bun1")).toBeTruthy();
    const card = view.baseElement.querySelector(
      '[data-testid="mcp-server-db"]',
    );
    expect(card?.textContent).toContain("db-mcp --readonly");
    expect(card?.textContent).toContain("db.ping → ping");
    expectNoEditing(view);
  });
});
