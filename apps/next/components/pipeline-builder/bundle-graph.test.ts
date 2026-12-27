/**
 * The builder's pipeline graph draws card footers: every step runs in the
 * repo default (`devcontainer`, no connector marks), since a bundle's steps
 * can't hold an environment or MCP servers, and waits draw no footer. The
 * automation round's step cards draw the same `devcontainer` footer.
 */
import { describe, expect, test } from "bun:test";
import { bugReproEntry } from "@scarn/sdk/library";
import { defaultLibraryBundle } from "@scarn/core/pipeline-definitions/library/domain/library-bundle";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import {
  buildBundleAutomationGraph,
  buildBundlePipelineGraph,
} from "./bundle-graph";
import type { BuilderBundle } from "./rename-bundle-key";

const bugRepro = (): BuilderBundle => {
  const { steps, pipeline, automation } = defaultLibraryBundle(bugReproEntry);
  if (!pipeline) throw new Error("No bug-repro pipeline");
  return {
    steps: steps.map(({ base, ...step }) => {
      void base;
      return step;
    }),
    pipeline: pipeline.document,
    automation: automation?.document ?? null,
  };
};

const readyGraph = () => {
  const graph = buildBundlePipelineGraph(bugRepro());
  if (graph.status !== "ready") throw new Error(graph.message);
  return graph;
};

describe("buildBundlePipelineGraph footers", () => {
  test("every step card runs in the devcontainer with no connector marks", () => {
    const steps = readyGraph().nodes.filter(
      (node) => node.data.kind === "step",
    );

    expect(steps.length).toBeGreaterThan(0);
    for (const node of steps) {
      expect(node.data.footer?.lead?.text).toBe("devcontainer");
      expect(node.data.footer?.items).toEqual([]);
    }
  });

  test("a decision or reply wait has no footer", () => {
    const { nodes } = readyGraph();
    const nodeOf = (id: string) => {
      const node = nodes.find((candidate) => candidate.id === id);
      if (!node) throw new Error(`No ${id} node`);
      return node;
    };

    expect(nodeOf("review").data.footer ?? null).toBeNull();
    expect(nodeOf("reply").data.footer ?? null).toBeNull();
  });
});

describe("buildBundleAutomationGraph footers", () => {
  test("a round step card runs in the devcontainer", () => {
    const bundle = bugRepro();
    const automation = structuredClone(bundle.automation);
    const rules = (automation?.["rules"] ?? []) as AnyJsonObject[];
    const next = rules[0]?.["next"] as { routes: AnyJsonObject[] } | undefined;
    const route = next?.routes[0];
    const stepKey = bundle.steps[0]?.key;
    if (!route || !stepKey) throw new Error("No bug-repro route or step");
    route["kind"] = "step";
    route["to"] = stepKey;

    const graph = buildBundleAutomationGraph(
      { ...bundle, automation },
      "Bug repro",
    );
    if (graph?.status !== "ready") throw new Error("No automation round");
    const steps = graph.model.nodes.filter((node) => node.kind === "step");

    expect(steps.length).toBeGreaterThan(0);
    for (const node of steps) {
      expect(node.footer?.lead?.text).toBe("devcontainer");
    }
  });
});
