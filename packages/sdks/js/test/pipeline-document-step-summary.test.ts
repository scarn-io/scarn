import { describe, expect, test } from "bun:test";
import type { z } from "zod";
import type { environmentRefReadSchema } from "../src/environment";
import {
  CATALOG_CONNECTOR_IDS,
  CONNECTORS,
  github,
  playwright,
} from "../src/connectors";
import {
  stepSummarySchema,
  summarizeNode,
  summarizeStep,
  type SummarizableStep,
} from "../src/contracts/pipeline-document";
import { compileMcps } from "../src/definitions/steps/compile-mcps";
import type { OpenCodeMcpServers } from "../src/opencode-mcp";
import type { StepDefinitionSpec } from "../src/definitions/steps/define-step";

const mcpJson = (mcps: Parameters<typeof compileMcps>[0]) =>
  compileMcps(mcps, "s").opencodeMcpJson;

const step = (overrides: Partial<SummarizableStep> = {}): SummarizableStep => ({
  key: "fix-bug",
  kind: "user_defined",
  environment: null,
  opencodeMcpJson: null,
  ...overrides,
});

describe("summarizeStep environment", () => {
  test.concurrent("the repo default is an inline devcontainer", () => {
    expect(summarizeStep(step())).toEqual({
      stepKey: "fix-bug",
      environment: { kind: "inline", runtime: null },
      connectors: [],
    });
  });

  test.concurrent(
    "an inline environment with no runtime is the default",
    () => {
      expect(
        summarizeStep(step({ environment: { kind: "inline" } })).environment,
      ).toEqual({ kind: "inline", runtime: null });
    },
  );

  test.concurrent("an inline devcontainer keeps its config", () => {
    const runtime = {
      kind: "devcontainer",
      config: ".devcontainer/ci/devcontainer.json",
    } as const;
    expect(
      summarizeStep(step({ environment: { kind: "inline", runtime } }))
        .environment,
    ).toEqual({ kind: "inline", runtime });
  });

  test.concurrent.each([
    { kind: "host" } as const,
    { kind: "image", ref: "ghcr.io/acme/ci:1" } as const,
    { kind: "managed", id: "bun1" } as const,
  ])("an inline $kind runtime", (runtime) => {
    expect(
      summarizeStep(step({ environment: { kind: "inline", runtime } }))
        .environment,
    ).toEqual({ kind: "inline", runtime });
  });

  test.concurrent("a resolved named environment carries its runtime", () => {
    const runtime = {
      kind: "image",
      ref: "mcr.microsoft.com/playwright:v1",
    } as const;
    const summary = summarizeStep(
      step({ environment: { kind: "named", name: "playwright" } }),
      (name) => (name === "playwright" ? runtime : undefined),
    );
    expect(summary.environment).toEqual({
      kind: "named",
      name: "playwright",
      runtime,
    });
  });

  test.concurrent("an unresolved named environment has no runtime", () => {
    const named = step({ environment: { kind: "named", name: "gone" } });
    const unresolved = { kind: "named", name: "gone", runtime: null } as const;
    expect(summarizeStep(named).environment).toEqual(unresolved);
    expect(summarizeStep(named, () => undefined).environment).toEqual(
      unresolved,
    );
    expect(summarizeStep(named, () => null).environment).toEqual(unresolved);
  });
});

describe("summarizeStep connectors", () => {
  test.concurrent("an MCP tool step runs on the worker with its server", () => {
    const summary = summarizeStep(
      step({
        kind: "mcp_tool",
        environment: { kind: "inline", runtime: { kind: "host" } },
        opencodeMcpJson: mcpJson({ github }),
      }),
    );
    expect(summary.environment).toEqual({ kind: "worker" });
    expect(summary.connectors).toEqual([{ id: "github", server: "github" }]);
  });

  test.concurrent(
    "a remote server is matched by its auth connection, not its key",
    () => {
      const summary = summarizeStep(
        step({
          opencodeMcpJson: mcpJson({ gh: github }),
        }),
      );
      expect(summary.connectors).toEqual([{ id: "github", server: "gh" }]);
    },
  );

  test.concurrent("a local server is matched by its key", () => {
    const summary = summarizeStep(
      step({ opencodeMcpJson: mcpJson({ playwright }) }),
    );
    expect(summary.connectors).toEqual([
      { id: "playwright", server: "playwright" },
    ]);
  });

  test.concurrent("an unknown server has no id", () => {
    const opencodeMcpJson: OpenCodeMcpServers = {
      "my-tools": { type: "local", command: ["./bin/mcp"] },
      internal: {
        type: "remote",
        url: "https://mcp.example.com/",
        auth: { connection: "acme-internal" },
      },
      repo: { type: "ref" },
    };
    const summary = summarizeStep(step({ opencodeMcpJson }));
    expect(summary.connectors).toEqual([
      { id: null, server: "internal" },
      { id: null, server: "my-tools" },
      { id: null, server: "repo" },
    ]);
  });

  test.concurrent("connectors are sorted by server name", () => {
    const opencodeMcpJson: OpenCodeMcpServers = {
      zeta: { type: "local", command: ["./z"] },
      alpha: { type: "local", command: ["./a"] },
    };
    const summary = summarizeStep(step({ opencodeMcpJson }));
    expect(summary.connectors.map((c) => c.server)).toEqual(["alpha", "zeta"]);
  });

  test.concurrent("a summary with a node id parses", () => {
    const summary = {
      nodeId: "fix",
      ...summarizeStep(step({ opencodeMcpJson: mcpJson({ playwright }) })),
      override: null,
    };
    expect(stepSummarySchema.parse(summary)).toEqual(summary);
  });
});

describe("summarizeNode", () => {
  const staging = { kind: "managed", id: "node24" } as const;
  const resolve = (name: string) => (name === "staging" ? staging : null);

  test.concurrent("a node without an environment is the step's summary", () => {
    const named = step({ environment: { kind: "named", name: "browser" } });
    expect(summarizeNode({ nodeId: "fix" }, named, resolve)).toEqual({
      nodeId: "fix",
      ...summarizeStep(named, resolve),
      override: null,
    });
  });

  test.concurrent(
    "a node's environment runs instead, and the override names the step's",
    () => {
      const summary = summarizeNode(
        {
          nodeId: "fix",
          environment: { name: "staging", inputs: { region: "eu" } },
        },
        step({
          environment: { kind: "named", name: "browser" },
          opencodeMcpJson: mcpJson({ playwright }),
        }),
        resolve,
      );
      expect(summary).toEqual({
        nodeId: "fix",
        stepKey: "fix-bug",
        environment: { kind: "named", name: "staging", runtime: staging },
        connectors: [{ id: "playwright", server: "playwright" }],
        override: {
          stepEnvironment: { kind: "named", name: "browser" },
          inputs: { region: "eu" },
        },
      });
      expect(stepSummarySchema.parse(summary)).toEqual(summary);
    },
  );

  test.concurrent("a repo-default step's override says the default", () => {
    const summary = summarizeNode(
      { nodeId: "fix", environment: { name: "staging" } },
      step(),
    );
    expect(summary.environment).toEqual({
      kind: "named",
      name: "staging",
      runtime: null,
    });
    expect(summary.override).toEqual({
      stepEnvironment: { kind: "default" },
      inputs: {},
    });
    expect(stepSummarySchema.parse(summary)).toEqual(summary);
  });

  test.concurrent("an inline step's override keeps its runtime", () => {
    const summary = summarizeNode(
      {
        nodeId: "fix",
        environment: { name: "staging", inputs: { region: "eu" } },
      },
      step({
        environment: {
          kind: "inline",
          runtime: { kind: "image", ref: "node:24" },
        },
      }),
      resolve,
    );
    expect(summary.environment).toEqual({
      kind: "named",
      name: "staging",
      runtime: staging,
    });
    expect(summary.override).toEqual({
      stepEnvironment: {
        kind: "inline",
        runtime: { kind: "image", ref: "node:24" },
      },
      inputs: { region: "eu" },
    });
    expect(stepSummarySchema.parse(summary)).toEqual(summary);
  });

  test.concurrent("an inline step without a runtime has a null runtime", () => {
    const summary = summarizeNode(
      { nodeId: "fix", environment: { name: "staging" } },
      step({ environment: { kind: "inline" } }),
    );
    expect(summary.override?.stepEnvironment).toEqual({
      kind: "inline",
      runtime: null,
    });
  });

  test.concurrent("an MCP tool node stays on the worker", () => {
    const summary = summarizeNode(
      { nodeId: "fix", environment: { name: "staging" } },
      step({ kind: "mcp_tool" }),
    );
    expect(summary.environment).toEqual({ kind: "worker" });
    expect(summary.override).toBeNull();
  });
});

describe("catalog connector ids", () => {
  test.concurrent("match CONNECTORS", () => {
    expect<string[]>([...CATALOG_CONNECTOR_IDS].sort()).toEqual(
      Object.keys(CONNECTORS).sort(),
    );
  });

  test.concurrent("each handle's server name is its connector id", () => {
    for (const [id, connector] of Object.entries(CONNECTORS)) {
      expect(connector.mcp.name).toBe(id);
    }
  });
});

// A local step definition is summarizable as it is.
const _localSpecFits = (spec: StepDefinitionSpec): SummarizableStep => spec;
void _localSpecFits;

// So is a stored step definition's environment as read.
const _storedEnvironmentFits = (
  environment: z.output<typeof environmentRefReadSchema>,
): SummarizableStep["environment"] => environment;
void _storedEnvironmentFits;
