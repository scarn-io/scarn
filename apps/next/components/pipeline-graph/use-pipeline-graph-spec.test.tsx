import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cleanup, render, waitFor } from "@testing-library/react";
import {
  parseUuidV7,
  type PipelineVersionContract,
} from "@scarn/api/frontend-contracts";
import type { StepSummary } from "@scarn/sdk/contracts/pipeline-document";
import type { StudioNode } from "@scarn/pipeline-studio-ui";
import { installDom } from "@/tests/support/install-dom";

const VERSION_ID = "019e9a92-b432-73e8-9341-3519156fa701";
const DEFINITION_ID = "019e9a92-b432-73e8-9341-3519156fa703";

const SUMMARIES: StepSummary[] = [
  {
    nodeId: "review",
    stepKey: "review",
    environment: { kind: "named", name: "playwright", runtime: null },
    connectors: [{ id: null, server: "acme" }],
    override: null,
  },
];

type SummariesResponse =
  | { data: StepSummary[]; error: null }
  | { data: null; error: { status: number; value: unknown } };

let respond: () => Promise<SummariesResponse> = () =>
  Promise.resolve({ data: SUMMARIES, error: null });
const requested: { pipelineDefinitionId: string; version: number }[] = [];

void mock.module("@/app/_lib/scarn-browser-api-client", () => ({
  getBrowserScarnApiClient: () => ({
    api: {
      "pipeline-definitions": ({
        pipelineDefinitionId,
      }: {
        pipelineDefinitionId: string;
      }) => ({
        versions: ({ version }: { version: number }) => ({
          "step-summaries": {
            get: () => {
              requested.push({ pipelineDefinitionId, version });
              return respond();
            },
          },
        }),
      }),
    },
  }),
}));

const { __resetPipelineGraphSpecCacheForTests, usePipelineGraphSpec } =
  await import("./use-pipeline-graph-spec");

const buildVersion = (id: string): PipelineVersionContract => ({
  id: parseUuidV7(id),
  pipelineDefinitionId: parseUuidV7(DEFINITION_ID),
  version: 3,
  schemaVersion: 1,
  contentHash: "hash",
  origin: "push",
  createdByUserId: null,
  gitCommit: null,
  gitBranch: null,
  definition: {
    schemaVersion: 1,
    key: "quality-gate-pipeline",
    start: { to: "review" },
    nodes: {
      review: {
        kind: "step",
        step: "review",
        next: {
          routes: [{ to: "approve" }],
        },
      },
      approve: {
        kind: "wait",
        for: "decision",
        actions: [
          { key: "approve", label: "Approve", body: "optional" },
          { key: "reject", label: "Reject", body: "optional" },
        ],
        next: {
          routes: [{ to: "done" }],
        },
      },
      done: { kind: "succeed" },
    },
  },
  steps: [],
  createdAt: "2026-01-01T00:00:00.000Z",
});

function describeFooter(node: StudioNode | undefined): string {
  const footer = node?.data.footer;
  if (footer === undefined) return "none";
  if (footer === null) return "null";
  const lead = footer.lead?.text ?? "-";
  const items = footer.items.map((item) => item.label).join(",");
  return `${lead}|${items}`;
}

function Probe({
  version,
  failed = false,
}: {
  version: PipelineVersionContract | null;
  failed?: boolean;
}) {
  const { nodes, edges, loading, error } = usePipelineGraphSpec(
    version,
    failed,
  );
  const review = nodes.find((node) => node.id === "review");
  return (
    <div>
      <div data-testid="probe">
        {loading
          ? "loading"
          : `nodes:${String(nodes.length)}:edges:${String(edges.length)}`}
        {error ? `:error:${error}` : ""}
      </div>
      <div data-testid="footer">{describeFooter(review)}</div>
    </div>
  );
}

describe("usePipelineGraphSpec", () => {
  beforeEach(() => {
    __resetPipelineGraphSpecCacheForTests();
    installDom();
    requested.length = 0;
    respond = () => Promise.resolve({ data: SUMMARIES, error: null });
  });

  afterEach(() => {
    cleanup();
  });

  test("translates the version's document, including the synthetic start node", async () => {
    const view = render(<Probe version={buildVersion(VERSION_ID)} />);
    expect(view.getByTestId("probe").textContent).toBe("nodes:4:edges:3");
    await waitFor(() => {
      expect(view.getByTestId("footer").textContent).toBe("playwright|acme");
    });
    expect(view.getByTestId("probe").textContent).toBe("nodes:4:edges:3");
  });

  test("reports loading until a version arrives, and an error when it failed", () => {
    const loading = render(<Probe version={null} />);
    expect(loading.getByTestId("probe").textContent).toBe("loading");
    expect(requested).toEqual([]);
    loading.unmount();

    const failed = render(<Probe version={null} failed />);
    expect(failed.getByTestId("probe").textContent).toContain(":error:");
  });

  test("fetches the version's step summaries and passes them to the step footers", async () => {
    const view = render(<Probe version={buildVersion(VERSION_ID)} />);
    await waitFor(() => {
      expect(view.getByTestId("footer").textContent).toBe("playwright|acme");
    });
    expect(requested).toEqual([
      { pipelineDefinitionId: DEFINITION_ID, version: 3 },
    ]);
  });

  test("draws empty footers that reserve the height while the summaries load", () => {
    respond = () => new Promise(() => {});
    const view = render(<Probe version={buildVersion(VERSION_ID)} />);
    expect(view.getByTestId("probe").textContent).toBe("nodes:4:edges:3");
    expect(view.getByTestId("footer").textContent).toBe("-|");
  });

  test("keeps the empty footers when the summaries fail to load", async () => {
    respond = () =>
      Promise.resolve({
        data: null,
        error: { status: 500, value: { message: "boom" } },
      });
    const view = render(<Probe version={buildVersion(VERSION_ID)} />);
    await waitFor(() => {
      expect(requested).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(view.getByTestId("probe").textContent).toBe("nodes:4:edges:3");
    expect(view.getByTestId("footer").textContent).toBe("-|");
  });

  test("reuses loaded summaries across remounts without refetching", async () => {
    const first = render(<Probe version={buildVersion(VERSION_ID)} />);
    await waitFor(() => {
      expect(first.getByTestId("footer").textContent).toBe("playwright|acme");
    });
    first.unmount();

    const second = render(<Probe version={buildVersion(VERSION_ID)} />);
    expect(second.getByTestId("footer").textContent).toBe("playwright|acme");
    expect(requested).toHaveLength(1);
  });
});
