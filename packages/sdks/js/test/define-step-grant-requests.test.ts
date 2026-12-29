import { GRANT, GRANT_REQUESTS } from "../src/brands";
import { describe, expect, test } from "bun:test";
import {
  defineCodeStep,
  defineStep,
  Features,
  toStepSpec,
  type AnyStepFeature,
} from "../src/steps";
import { notion } from "./mcp-tool-step-fixtures";
import { authoringError } from "./test-support";

describe("Features.grantRequests()", () => {
  test("adds no result fields, no prompt section and no grant", () => {
    const feature = Features.grantRequests();
    expect(feature[GRANT_REQUESTS]).toBe(true);
    expect(feature._resultExtension).toBeUndefined();
    expect(feature._promptAddition).toBe("");
    expect(feature[GRANT]).toBeUndefined();
  });

  test("defineStep sets grantRequests and leaves the prompt as written", () => {
    const step = toStepSpec(
      defineStep({
        key: "agent",
        name: "Agent",
        agentPrompt: "Do it.",
        turns: { until: "finished", max: 5 },
        features: [Features.grantRequests()],
      }),
    );
    expect(step.grantRequests).toBe(true);
    expect(step.prompt).toBe("Do it.");
    expect(step.grants).toBeUndefined();
  });

  test("defineStep omits grantRequests without the feature", () => {
    const step = toStepSpec(
      defineStep({ key: "agent", name: "Agent", agentPrompt: "Do it." }),
    );
    expect(step).not.toHaveProperty("grantRequests");
  });

  test("defineCodeStep refuses it", () => {
    expect(
      authoringError(() =>
        defineCodeStep({
          key: "code",
          name: "Code",
          // @ts-expect-error a code step has no agent to ask for grants
          features: [Features.grantRequests()],
          fn: () => ({}),
        }),
      ).code,
    ).toBe("STEP_GRANT_REQUESTS_UNSUPPORTED");
  });

  test("MCP tool steps refuse it", () => {
    const features: AnyStepFeature[] = [Features.grantRequests()];
    expect(
      authoringError(() =>
        notion.tools.search.step({
          key: "search",
          ...({ features } as object),
        }),
      ).code,
    ).toBe("STEP_GRANT_REQUESTS_UNSUPPORTED");
  });
});
