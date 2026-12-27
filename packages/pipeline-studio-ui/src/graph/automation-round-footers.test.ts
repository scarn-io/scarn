import { describe, expect, test } from "bun:test";
import type { StepSummaryBody } from "@scarn/sdk/contracts/pipeline-document";
import {
  MENTIONS,
  NO_GRANTS,
  NO_PIPELINES,
  POLLER,
} from "./automation-round-fixtures";
import { buildAutomationRound } from "./automation-round-model";
import type { AutomationRoundModel } from "./automation-round-types";
import { footerFromStepSummary } from "./step-footer";

const POLL_LINEAR: StepSummaryBody = {
  stepKey: "poll-linear",
  environment: { kind: "named", name: "ci", runtime: null },
  connectors: [{ id: "linear", server: "linear" }],
};

const footersOf = (model: AutomationRoundModel) =>
  model.nodes.map((node) => [
    node.id,
    "footer" in node ? node.footer : "no footer field",
  ]);

describe("buildAutomationRound — step footers", () => {
  test("without stepSummaries, no node has a footer", () => {
    const model = buildAutomationRound(POLLER, NO_GRANTS, NO_PIPELINES);
    expect(model.nodes.some((node) => "footer" in node)).toBe(false);
  });

  test("a step with a summary gets its footer; one without reserves the row", () => {
    const model = buildAutomationRound(POLLER, NO_GRANTS, NO_PIPELINES, {
      stepSummaries: new Map([["poll-linear", POLL_LINEAR]]),
    });
    const steps = model.nodes.flatMap((node) =>
      node.kind === "step" ? [[node.id, node.footer]] : [],
    );
    expect(steps).toEqual([
      ["step:poll-linear@project", footerFromStepSummary(POLL_LINEAR)],
      ["step:digest@project", { lead: null, items: [] }],
      ["step:triage@workItem", { lead: null, items: [] }],
    ]);
    expect(steps[0]?.[1]).toMatchObject({ lead: { text: "ci" } });
  });

  test("pipeline targets and triggers never get a footer", () => {
    const model = buildAutomationRound(MENTIONS, NO_GRANTS, NO_PIPELINES, {
      stepSummaries: new Map([["poll-linear", POLL_LINEAR]]),
    });
    expect(footersOf(model)).toEqual([
      ["trigger:0", "no footer field"],
      ["pipeline:answer-question@project", "no footer field"],
      ["trigger:1", "no footer field"],
      ["step:poll-linear@project", footerFromStepSummary(POLL_LINEAR)],
    ]);
  });

  test("an empty map gives every step an empty footer", () => {
    const model = buildAutomationRound(MENTIONS, NO_GRANTS, NO_PIPELINES, {
      stepSummaries: new Map(),
    });
    expect(model.nodes.at(-1)).toMatchObject({
      kind: "step",
      footer: { lead: null, items: [] },
    });
  });
});
