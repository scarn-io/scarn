import { describe, expect, test } from "bun:test";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import { renderToStaticMarkup } from "react-dom/server";
import { GraphNode, type GraphNodeType } from "./GraphNode";
import { EMPTY_NODE_DECORATION, type CardFooter } from "./graph-decoration";
import type { StudioNodeData } from "./studio-graph-types";

function render(footer?: CardFooter | null): string {
  const data: StudioNodeData = {
    label: "Investigate",
    kind: "step",
    stepKey: "investigate",
    issues: [],
    shape: { kind: "none" },
    footer,
  };
  const props = {
    id: "n",
    data: { ...data, decoration: EMPTY_NODE_DECORATION },
    selected: false,
  } as unknown as NodeProps<GraphNodeType>;
  return renderToStaticMarkup(
    <ReactFlowProvider>
      <GraphNode {...props} />
    </ReactFlowProvider>,
  );
}

describe("GraphNode card footer", () => {
  test("renders the lead and marks with their accessible names", () => {
    const html = render({
      lead: { label: "Runs in the repo's devcontainer", text: "devcontainer" },
      items: [
        { label: "GitHub", icon: { path: "M0 0h24v24H0z", color: "#24292f" } },
        {
          label: "Linear",
          icon: { letter: "L", color: "#5e6ad2" },
          dot: "#f59e0b",
          status: "needs-setup",
        },
      ],
    });
    expect(html).toContain('class="pipeline-graph-footer"');
    expect(html).toContain('aria-label="Runs in the repo&#x27;s devcontainer"');
    expect(html).toContain(">devcontainer</span>");
    expect(html).toContain('aria-label="GitHub"');
    expect(html).toContain('d="M0 0h24v24H0z"');
    expect(html).toContain('aria-label="Linear"');
    expect(html).toContain('data-status="needs-setup"');
    expect(html).toContain("height:28px");
  });

  test("draws an empty footer row, and none without a footer", () => {
    expect(render({ lead: null, items: [] })).toContain(
      'class="pipeline-graph-footer"',
    );
    expect(render()).not.toContain("pipeline-graph-footer");
    expect(render(null)).not.toContain("pipeline-graph-footer");
  });

  test("a marked lead draws its marker, an unmarked one none", () => {
    const lead = { label: "staging, chosen by this pipeline", text: "staging" };
    expect(render({ lead: { ...lead, marked: true }, items: [] })).toContain(
      "data-marker",
    );
    expect(render({ lead, items: [] })).not.toContain("data-marker");
  });

  test("an item with onSelect renders as a button", () => {
    const html = render({
      lead: null,
      items: [{ label: "Set up Slack", text: "Slack", onSelect: () => {} }],
    });
    expect(html).toContain('<button type="button"');
    expect(html).toContain('aria-label="Set up Slack"');
  });
});
