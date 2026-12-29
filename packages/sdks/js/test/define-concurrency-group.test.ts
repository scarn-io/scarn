import { TAG } from "../src/brands";
import { describe, expect, test } from "bun:test";
import {
  defineConcurrencyGroup,
  isConcurrencyGroupHandle,
} from "../src/concurrency-groups";
import {
  attachConcurrencyGroupHandles,
  concurrencyGroupHandlesInModule,
  reachedConcurrencyGroupHandles,
} from "../src/push/collect-concurrency-groups";

describe("defineConcurrencyGroup", () => {
  test("defaults per to workItem", () => {
    const group = defineConcurrencyGroup({ key: "branch", max: 1, waiting: 5 });
    expect(group).toEqual({
      kind: "concurrency-group",
      key: "branch",
      content: { per: "workItem", max: 1, waiting: 5 },
    });
    expect(isConcurrencyGroupHandle(group)).toBe(true);
  });

  test("keeps per and description", () => {
    const group = defineConcurrencyGroup({
      key: "jira",
      per: "project",
      max: 2,
      waiting: 0,
      description: "Jira rate limit",
    });
    expect(group.content).toEqual({
      per: "project",
      max: 2,
      waiting: 0,
      description: "Jira rate limit",
    });
  });
});

describe("concurrency-group collection helpers", () => {
  const branch = defineConcurrencyGroup({ key: "branch", max: 1, waiting: 5 });
  const jira = defineConcurrencyGroup({ key: "jira", max: 1, waiting: 0 });

  test("attached handles are reachable but not enumerable", () => {
    const step = attachConcurrencyGroupHandles({ key: "s" }, [branch]);
    expect(reachedConcurrencyGroupHandles(step)).toEqual([branch]);
    expect(Object.keys(step)).toEqual(["key"]);
    expect(JSON.stringify(step)).toBe('{"key":"s"}');
  });

  test("finds exported handles, then ones steps and the default export reach", () => {
    const step = attachConcurrencyGroupHandles({ key: "s" }, [branch, jira]);
    const automation = attachConcurrencyGroupHandles(
      { [TAG]: "automation_document" },
      [jira],
    );
    const found = concurrencyGroupHandlesInModule(
      { branch, default: automation },
      [step],
    );
    expect(found).toEqual([
      { handle: branch, exported: true },
      { handle: jira, exported: false },
    ]);
  });
});
