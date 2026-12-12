import { expect, test } from "bun:test";
import { NO_GRANTS, NO_PIPELINES } from "./automation-round-fixtures";
import { buildAutomationRound } from "./automation-round-model";

test("GitHub rules are triggers feeding steps without a work item", () => {
  const model = buildAutomationRound(
    {
      key: "github",
      document: {
        kind: "automation",
        schemaVersion: 1,
        key: "github",
        scope: "project",
        rules: [{
          key: "issues",
          event: "integrations.github.issues",
          next: { routes: [{ kind: "step", to: "triage" }] },
        }],
      },
    },
    NO_GRANTS,
    NO_PIPELINES,
  );
  expect(model.nodes[0]).toMatchObject({
    kind: "trigger",
    event: "integrations.github.issues",
    match: "first",
  });
  expect(model.nodes[1]).toMatchObject({ kind: "step", on: null });
});
