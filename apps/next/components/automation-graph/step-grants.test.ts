import { describe, expect, test } from "bun:test";
import type { StepDefinitionContract } from "@scarn/api/frontend-contracts";
import {
  stepConnectorUsage,
  stepGrantsByKey,
  stepSummariesByKey,
} from "./step-grants";

const definition = (
  overrides: Partial<StepDefinitionContract> &
    Pick<StepDefinitionContract, "key" | "version">,
) =>
  ({
    status: "active",
    kind: "opencode",
    environment: null,
    opencodeMcpJson: null,
    grants: [],
    ...overrides,
  }) as StepDefinitionContract;

describe("stepSummariesByKey", () => {
  test("summarises each key's highest active version", () => {
    const summaries = stepSummariesByKey([
      definition({ key: "plan", version: 1 }),
      definition({
        key: "plan",
        version: 2,
        environment: { kind: "named", name: "ci" },
        opencodeMcpJson: {
          playwright: { type: "local", command: ["npx", "playwright"] },
        },
      }),
      definition({ key: "plan", version: 3, status: "draft" }),
      definition({ key: "poll", version: 1, kind: "mcp_tool" }),
      definition({ key: "gone", version: 1, status: "archived" }),
    ]);
    expect([...summaries]).toEqual([
      [
        "plan",
        {
          stepKey: "plan",
          environment: { kind: "named", name: "ci", runtime: null },
          connectors: [{ id: "playwright", server: "playwright" }],
        },
      ],
      [
        "poll",
        { stepKey: "poll", environment: { kind: "worker" }, connectors: [] },
      ],
    ]);
  });

  test("an inline environment keeps its runtime", () => {
    const summaries = stepSummariesByKey([
      definition({
        key: "build",
        version: 1,
        environment: { kind: "inline", runtime: { kind: "host" } },
      }),
    ]);
    expect(summaries.get("build")?.environment).toEqual({
      kind: "inline",
      runtime: { kind: "host" },
    });
  });

  test("no definitions, no summaries", () => {
    expect(stepSummariesByKey([]).size).toBe(0);
  });
});

describe("stepConnectorUsage", () => {
  test("lists the catalog connectors each key's highest active version mounts", () => {
    const usage = stepConnectorUsage([
      definition({
        key: "plan",
        version: 1,
        name: "Plan v1",
        opencodeMcpJson: {
          playwright: { type: "local", command: ["npx", "playwright"] },
        },
      }),
      definition({
        key: "plan",
        version: 2,
        name: "Plan",
        opencodeMcpJson: {
          github: { type: "remote", url: "https://api.githubcopilot.com/mcp/" },
          custom: { type: "local", command: ["./custom-mcp"] },
        },
      }),
      definition({ key: "poll", version: 1, name: "Poll" }),
      definition({
        key: "gone",
        version: 1,
        name: "Gone",
        status: "archived",
        opencodeMcpJson: {
          playwright: { type: "local", command: ["npx", "playwright"] },
        },
      }),
    ]);
    expect(usage).toEqual([
      { key: "plan", name: "Plan", connectorIds: ["github-mcp"] },
      { key: "poll", name: "Poll", connectorIds: [] },
    ]);
  });
});

describe("stepGrantsByKey", () => {
  test("keeps the highest active version's work item grants", () => {
    const grants = stepGrantsByKey([
      definition({
        key: "plan",
        version: 1,
        grants: [{ resource: "workItem", action: "close", scope: "self" }],
      }),
      definition({ key: "plan", version: 2 }),
    ]);
    expect([...grants]).toEqual([["plan", []]]);
  });
});
