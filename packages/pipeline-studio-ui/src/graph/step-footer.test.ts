import { describe, expect, test } from "bun:test";
import type {
  StepSummary,
  StepSummaryConnector,
  StepSummaryEnvironment,
  StepSummaryRuntime,
} from "@scarn/sdk/contracts/pipeline-document";
import { CONNECTOR_MARKS } from "./connector-marks";
import {
  footerFromStepSummary,
  nodeFooterLookup,
  type ConnectorLookup,
} from "./step-footer";

function summary(
  environment: StepSummaryEnvironment,
  connectors: StepSummaryConnector[] = [],
): StepSummary {
  return {
    nodeId: "fix",
    stepKey: "fix",
    environment,
    connectors,
    override: null,
  };
}

function server(name: string): StepSummaryConnector {
  return { id: null, server: name };
}

const FAKE_MARKS: ConnectorLookup = {
  mark: (_id, name) => ({ letter: name, color: "red" }),
  label: (_id, name) => `Label ${name}`,
};

describe("footerFromStepSummary — lead", () => {
  test("a named environment shows its name and its runtime in the tooltip", () => {
    const { lead } = footerFromStepSummary(
      summary({
        kind: "named",
        name: "playwright",
        runtime: { kind: "image", ref: "mcr.microsoft.com/playwright:v1" },
      }),
    );
    expect(lead).toEqual({
      text: "playwright",
      label:
        "Runs in the named environment playwright: image mcr.microsoft.com/playwright:v1",
    });
  });

  test("an unresolved named environment names only the environment", () => {
    const { lead } = footerFromStepSummary(
      summary({ kind: "named", name: "ci", runtime: null }),
    );
    expect(lead).toEqual({
      text: "ci",
      label: "Runs in the named environment ci",
    });
  });

  test("the repo default and an inline devcontainer show devcontainer", () => {
    for (const runtime of [null, { kind: "devcontainer" as const }]) {
      expect(
        footerFromStepSummary(summary({ kind: "inline", runtime })).lead,
      ).toEqual({
        text: "devcontainer",
        label: "Runs in the repo's devcontainer",
      });
    }
  });

  test("an inline host shows host", () => {
    const { lead } = footerFromStepSummary(
      summary({ kind: "inline", runtime: { kind: "host" } }),
    );
    expect(lead).toEqual({ text: "host", label: "Runs on the host" });
  });

  test("an inline image shows image with the ref in the tooltip", () => {
    const { lead } = footerFromStepSummary(
      summary({ kind: "inline", runtime: { kind: "image", ref: "node:22" } }),
    );
    expect(lead).toEqual({ text: "image", label: "Runs in the image node:22" });
  });

  test("an inline managed runtime shows managed with the id in the tooltip", () => {
    const { lead } = footerFromStepSummary(
      summary({ kind: "inline", runtime: { kind: "managed", id: "bun1" } }),
    );
    expect(lead).toEqual({
      text: "managed",
      label: "Runs in the managed runtime bun1",
    });
  });

  test("an MCP tool step shows only its server's mark", () => {
    const footer = footerFromStepSummary(
      summary({ kind: "worker" }, [{ id: "linear", server: "linear" }]),
    );
    expect(footer.lead).toBeNull();
    const linear = CONNECTOR_MARKS["linear"];
    expect(linear).toBeDefined();
    expect(footer.items).toEqual([
      {
        label: linear?.label ?? "",
        icon: { path: linear?.path ?? "", color: linear?.color ?? "" },
      },
    ]);
  });
});

describe("footerFromStepSummary — a pipeline's environment", () => {
  const staging = {
    kind: "named",
    name: "staging",
    runtime: { kind: "managed", id: "node24" },
  } as const;

  test("shows the node's environment, marked, naming the step's and the inputs", () => {
    const { lead } = footerFromStepSummary({
      ...summary(staging),
      override: {
        stepEnvironment: { kind: "named", name: "browser" },
        inputs: { url: "https://staging.test", region: "eu" },
      },
    });
    expect(lead).toEqual({
      text: "staging",
      marked: true,
      label:
        "staging, chosen by this pipeline; the step says browser. " +
        "Inputs: region: eu, url: https://staging.test. " +
        "Runs in the named environment staging: managed runtime node24",
    });
  });

  test("a repo-default step says so, and no inputs lists none", () => {
    const { lead } = footerFromStepSummary({
      ...summary({ ...staging, runtime: null }),
      override: { stepEnvironment: { kind: "default" }, inputs: {} },
    });
    expect(lead?.label).toBe(
      "staging, chosen by this pipeline; the step says the repo default. " +
        "Runs in the named environment staging",
    );
    expect(lead?.marked).toBe(true);
  });

  test("an inline step names its runtime", () => {
    const says = (runtime: StepSummaryRuntime | null) =>
      footerFromStepSummary({
        ...summary({ ...staging, runtime: null }),
        override: {
          stepEnvironment: { kind: "inline", runtime },
          inputs: { region: "eu" },
        },
      }).lead?.label;
    expect(says(null)).toBe(
      "staging, chosen by this pipeline; the step says an inline devcontainer. " +
        "Inputs: region: eu. Runs in the named environment staging",
    );
    expect(says({ kind: "devcontainer" })).toContain(
      "the step says an inline devcontainer.",
    );
    expect(says({ kind: "host" })).toContain("the step says an inline host.");
    expect(says({ kind: "image", ref: "node:24" })).toContain(
      "the step says an inline image node:24.",
    );
    expect(says({ kind: "managed", id: "node24" })).toContain(
      "the step says an inline managed runtime node24.",
    );
  });

  test("without an override the lead is unmarked", () => {
    const { lead } = footerFromStepSummary(summary(staging));
    expect(lead?.marked).toBeUndefined();
  });
});

describe("footerFromStepSummary — items", () => {
  test("an unknown connector gets its server's first letter and its server name", () => {
    const { items } = footerFromStepSummary(
      summary({ kind: "inline", runtime: null }, [server("acme-tools")]),
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.label).toBe("acme-tools");
    expect(items[0]?.icon).toMatchObject({ letter: "A" });
  });

  test("exactly 4 connectors show all 4 marks", () => {
    const { items } = footerFromStepSummary(
      summary(
        { kind: "inline", runtime: null },
        ["a", "b", "c", "d"].map(server),
      ),
      FAKE_MARKS,
    );
    expect(items.map((item) => item.label)).toEqual([
      "Label a",
      "Label b",
      "Label c",
      "Label d",
    ]);
  });

  test("5 connectors show 3 marks and a +2 naming the hidden ones", () => {
    const { items } = footerFromStepSummary(
      summary(
        { kind: "inline", runtime: null },
        ["a", "b", "c", "d", "e"].map(server),
      ),
      FAKE_MARKS,
    );
    expect(items).toHaveLength(4);
    expect(items.slice(0, 3).map((item) => item.icon)).toEqual([
      { letter: "a", color: "red" },
      { letter: "b", color: "red" },
      { letter: "c", color: "red" },
    ]);
    expect(items[3]).toEqual({
      text: "+2",
      label: "Also uses Label d, Label e",
    });
  });

  test("no connectors means no items", () => {
    expect(
      footerFromStepSummary(summary({ kind: "inline", runtime: null })).items,
    ).toEqual([]);
  });
});

describe("nodeFooterLookup", () => {
  test("decision, reply, event and timer waits get no footer", () => {
    const footerOf = nodeFooterLookup([]);
    for (const waitFor of ["decision", "reply", "event", "timer"] as const) {
      expect(footerOf("wait", { kind: "wait", for: waitFor })).toBeNull();
    }
  });
});
