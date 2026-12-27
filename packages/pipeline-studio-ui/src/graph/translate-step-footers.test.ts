import { describe, expect, test } from "bun:test";
import type {
  PipelineDocument,
  StepSummary,
  StepSummaryEnvironment,
} from "@scarn/sdk/contracts/pipeline-document";
import { CARD_FOOTER_HEIGHT, nodeLayoutSize } from "./studio-graph-visuals";
import type { StudioNode } from "./studio-graph-types";
import {
  stepSummariesFromCatalog,
  translateDocumentToGraph,
  translatePipelineToSnapshot,
} from "./translate-spec-to-graph";

const PIPELINE: PipelineDocument = {
  schemaVersion: 1,
  key: "fix-bug",
  start: { to: "triage" },
  nodes: {
    triage: { kind: "step", step: "triage", next: { routes: [{ to: "fix" }] } },
    fix: { kind: "step", step: "fix", next: { routes: [{ to: "review" }] } },
    review: {
      kind: "wait",
      for: "decision",
      actions: [{ key: "approve", label: "Approve", body: "optional" }],
      next: { routes: [{ to: "ping" }] },
    },
    ping: {
      kind: "wait",
      for: "event",
      event: "deploy.finished",
      next: { routes: [{ to: "done" }] },
    },
    done: { kind: "succeed" },
  },
} as PipelineDocument;

const SUMMARIES: StepSummary[] = [
  {
    nodeId: "triage",
    stepKey: "triage",
    environment: { kind: "named", name: "playwright", runtime: null },
    connectors: [{ id: null, server: "acme" }],
    override: null,
  },
];

function byId(nodes: StudioNode[]): Map<string, StudioNode> {
  return new Map(nodes.map((node) => [node.id, node]));
}

function heightOf(node: StudioNode | undefined): number {
  if (!node) throw new Error("missing node");
  return nodeLayoutSize(node.data).height;
}

describe("translateDocumentToGraph — step footers", () => {
  const plain = byId(translateDocumentToGraph(PIPELINE).nodes);
  const withSummaries = byId(
    translateDocumentToGraph(PIPELINE, [], {}, { stepSummaries: SUMMARIES })
      .nodes,
  );

  test("without summaries no node has a footer", () => {
    for (const node of plain.values()) {
      expect(node.data.footer).toBeUndefined();
    }
  });

  test("a step with a summary gets its footer, matched by node id", () => {
    const footer = withSummaries.get("triage")?.data.footer;
    expect(footer?.lead?.text).toBe("playwright");
    expect(footer?.items.map((item) => item.label)).toEqual(["acme"]);
  });

  test("a step without a summary gets an empty footer", () => {
    expect(withSummaries.get("fix")?.data.footer).toEqual({
      lead: null,
      items: [],
    });
  });

  test("every wait, start and end gets no footer", () => {
    for (const id of ["review", "ping", "done", "$start"]) {
      expect(withSummaries.get(id)?.data.footer ?? null).toBeNull();
    }
  });

  test("footers grow a card by the footer row; other cards keep their height", () => {
    for (const id of ["triage", "fix"]) {
      expect(heightOf(withSummaries.get(id))).toBe(
        heightOf(plain.get(id)) + CARD_FOOTER_HEIGHT,
      );
    }
    for (const id of ["review", "ping", "done", "$start"]) {
      expect(heightOf(withSummaries.get(id))).toBe(heightOf(plain.get(id)));
    }
  });

  test("footers move later cards down the layout", () => {
    const plainY = plain.get("done")?.position.y ?? 0;
    expect(withSummaries.get("done")?.position.y).toBeGreaterThan(plainY);
  });

  test("an empty summary list still reserves the row on every step", () => {
    const nodes = byId(
      translateDocumentToGraph(PIPELINE, [], {}, { stepSummaries: [] }).nodes,
    );
    expect(nodes.get("triage")?.data.footer).toEqual({ lead: null, items: [] });
  });

  test("translatePipelineToSnapshot passes summaries through", () => {
    const snapshot = translatePipelineToSnapshot(
      PIPELINE,
      [],
      {},
      { stepSummaries: SUMMARIES },
    );
    expect(
      snapshot.nodes.find((node) => node.id === "triage")?.data.footer?.lead
        ?.text,
    ).toBe("playwright");
  });
});

describe("stepSummariesFromCatalog", () => {
  const CONTRACT = {
    inputSchema: true,
    resultSchema: true,
    errors: [],
    sideEffects: false,
  } as const;
  const CATALOG = {
    triage: {
      ...CONTRACT,
      summary: {
        stepKey: "triage",
        environment: { kind: "worker" as const },
        connectors: [{ id: "linear", server: "linear" }],
      },
    },
    fix: CONTRACT,
  };

  test("keys each catalog summary by the step node that uses it", () => {
    expect(stepSummariesFromCatalog(PIPELINE, CATALOG)).toEqual([
      {
        nodeId: "triage",
        stepKey: "triage",
        environment: { kind: "worker" },
        connectors: [{ id: "linear", server: "linear" }],
        override: null,
      },
    ]);
  });

  test("a node's own environment replaces its step's, unresolved", () => {
    const document = {
      ...PIPELINE,
      nodes: {
        ...PIPELINE.nodes,
        fix: {
          kind: "step",
          step: "fix",
          environment: { name: "staging", inputs: { region: "eu" } },
          next: { routes: [{ to: "review" }] },
        },
      },
    } as PipelineDocument;
    const catalog = {
      ...CATALOG,
      fix: {
        ...CONTRACT,
        summary: {
          stepKey: "fix",
          environment: {
            kind: "named" as const,
            name: "browser",
            runtime: null,
          },
          connectors: [],
        },
      },
    };
    expect(
      stepSummariesFromCatalog(document, catalog).find(
        (summary) => summary.nodeId === "fix",
      ),
    ).toEqual({
      nodeId: "fix",
      stepKey: "fix",
      environment: { kind: "named", name: "staging", runtime: null },
      connectors: [],
      override: {
        stepEnvironment: { kind: "named", name: "browser" },
        inputs: { region: "eu" },
      },
    });
  });

  test("a node over an inline or repo-default step says which", () => {
    const document = {
      ...PIPELINE,
      nodes: {
        ...PIPELINE.nodes,
        fix: {
          kind: "step",
          step: "fix",
          environment: { name: "staging" },
          next: { routes: [{ to: "review" }] },
        },
      },
    } as PipelineDocument;
    const override = (environment: StepSummaryEnvironment) =>
      stepSummariesFromCatalog(document, {
        ...CATALOG,
        fix: {
          ...CONTRACT,
          summary: { stepKey: "fix", environment, connectors: [] },
        },
      }).find((summary) => summary.nodeId === "fix")?.override;
    expect(
      override({ kind: "inline", runtime: { kind: "image", ref: "node:24" } }),
    ).toEqual({
      stepEnvironment: {
        kind: "inline",
        runtime: { kind: "image", ref: "node:24" },
      },
      inputs: {},
    });
    expect(override({ kind: "inline", runtime: null })).toEqual({
      stepEnvironment: { kind: "default" },
      inputs: {},
    });
  });

  test("the footers it yields survive a JSON round trip", () => {
    const { nodes } = translateDocumentToGraph(PIPELINE, [], CATALOG, {
      stepSummaries: stepSummariesFromCatalog(PIPELINE, CATALOG),
    });
    const footers = nodes.map((node) => node.data.footer ?? null);
    expect(JSON.parse(JSON.stringify(footers))).toEqual(footers);
    expect(byId(nodes).get("triage")?.data.footer?.lead).toBeNull();
  });
});
