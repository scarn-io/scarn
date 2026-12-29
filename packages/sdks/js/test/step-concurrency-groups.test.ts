import { describe, expect, test } from "bun:test";
import { defineConcurrencyGroup } from "../src/concurrency-groups";
import { defineCodeStep, defineStep, toStepSpec } from "../src/steps";
import { reachedConcurrencyGroupHandles } from "../src/push/collect-concurrency-groups";
import { notion } from "./mcp-tool-step-fixtures";
import { authoringError } from "./test-support";

const branch = defineConcurrencyGroup({ key: "branch", max: 1, waiting: 5 });
const jira = defineConcurrencyGroup({
  key: "jira",
  per: "project",
  max: 1,
  waiting: 0,
});
const deploy = defineConcurrencyGroup({ key: "deploy", max: 1, waiting: 0 });

describe("step concurrency with named groups", () => {
  test("a single handle compiles to concurrencyGroups and no inline limit", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "p",
      concurrency: jira,
    });
    const spec = toStepSpec(step);
    expect(spec.concurrencyGroups).toEqual(["jira"]);
    expect("concurrency" in spec).toBe(false);
    expect(reachedConcurrencyGroupHandles(step)).toEqual([jira]);
  });

  test("an array stacks one inline limit and two handles", () => {
    const code = defineCodeStep({
      key: "c",
      name: "C",
      fn: () => ({}),
      concurrency: [branch, { max: 2, waiting: 1, per: "project" }, jira],
    });
    const spec = toStepSpec(code);
    expect(spec.concurrency).toEqual({ max: 2, waiting: 1, per: "project" });
    expect(spec.concurrencyGroups).toEqual(["branch", "jira"]);
    expect(reachedConcurrencyGroupHandles(code)).toEqual([branch, jira]);
  });

  test("an inline limit alone reaches no groups", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "p",
      concurrency: [{ max: 1, waiting: 0 }],
    });
    const spec = toStepSpec(step);
    expect(spec.concurrency).toEqual({ max: 1, waiting: 0 });
    expect("concurrencyGroups" in spec).toBe(false);
    expect(reachedConcurrencyGroupHandles(step)).toEqual([]);
    expect(Object.keys(step)).not.toContain("concurrencyGroupHandles");
  });

  test("an MCP tool step takes handles in concurrency", () => {
    const step = notion.tools.search.step({
      key: "search-docs",
      concurrency: [jira, { max: 1, waiting: 0 }],
    });
    const spec = toStepSpec(step);
    expect(spec.concurrency).toEqual({ max: 1, waiting: 0 });
    expect(spec.concurrencyGroups).toEqual(["jira"]);
    expect(reachedConcurrencyGroupHandles(step)).toEqual([jira]);
  });

  test("rejects more than one inline limit", () => {
    expect(
      authoringError(() =>
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "p",
          concurrency: [
            { max: 1, waiting: 0 },
            { max: 2, waiting: 0, per: "project" },
          ],
        }),
      ).code,
    ).toBe("STEP_CONCURRENCY_INVALID");
  });

  test("rejects more than two handles", () => {
    expect(
      authoringError(() =>
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "p",
          concurrency: [branch, jira, deploy],
        }),
      ).code,
    ).toBe("STEP_CONCURRENCY_INVALID");
  });

  test("rejects a group named twice", () => {
    const branchCopy = defineConcurrencyGroup({
      key: "branch",
      max: 1,
      waiting: 5,
    });
    expect(
      authoringError(() =>
        defineCodeStep({
          key: "c",
          name: "C",
          fn: () => ({}),
          concurrency: [branch, branchCopy],
        }),
      ).code,
    ).toBe("STEP_CONCURRENCY_GROUP_DUPLICATE");
  });

  test("rejects an entry that is neither a limit nor a handle", () => {
    expect(
      authoringError(() =>
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "p",
          concurrency: [branch, "jira" as unknown as typeof jira],
        }),
      ).code,
    ).toBe("STEP_CONCURRENCY_INVALID");
  });

  test("still checks the inline limit inside an array", () => {
    expect(
      authoringError(() =>
        defineStep({
          key: "s",
          name: "S",
          agentPrompt: "p",
          concurrency: [branch, { max: 0, waiting: 0 }],
        }),
      ).code,
    ).toBe("STEP_CONCURRENCY_INVALID");
  });
});
