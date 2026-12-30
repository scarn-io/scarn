import { describe, expect, test } from "bun:test";
import * as sdkJson from "../../../sdks/js/src/json";
import * as sdkBuiltIns from "../../../sdks/js/src/pipelines/built-ins";
import * as sdkStepContract from "../../../sdks/js/src/pipelines/step-contract";
import * as sdkNodeId from "../../../sdks/js/src/pipelines/node-id";
import * as sdkEvents from "../../../sdks/js/src/automations/events";
import * as automations from "../../src/automations";
import * as original from "../../src/pipelines";

/**
 * The SDK keeps internal copies of some pipeline document helpers and
 * schemas (it can't import shared-core). Each copy runs here next to its
 * original on the same cases.
 */
describe("SDK json copy", () => {
  test.each([[null], [1], ["x"], [[]], [{}], [{ a: 1 }], [[{}]]])(
    "isJsonObject agrees on %j",
    (value) => {
      expect(sdkJson.isJsonObject(value)).toBe(original.isJsonObject(value));
    },
  );

  test.each([
    [[]],
    [["nodes", "a"]],
    [["a/b", "c~d", 0]],
    [["", 12, "~1"]],
  ] as const)("jsonPointer agrees on %j", (segments) => {
    expect(sdkJson.jsonPointer(segments)).toBe(original.jsonPointer(segments));
  });
});

describe("SDK built-ins copy", () => {
  test("constants match", () => {
    expect(sdkBuiltIns.BUILT_IN_ERRORS).toEqual(original.BUILT_IN_ERRORS);
    expect(sdkBuiltIns.WAIT_ERRORS).toEqual(original.WAIT_ERRORS);
    expect(sdkBuiltIns.REPLY_RESULT_SCHEMA).toEqual(
      original.REPLY_RESULT_SCHEMA,
    );
    expect(sdkBuiltIns.CONVERSATION_RESULT_SCHEMA).toEqual(
      original.CONVERSATION_RESULT_SCHEMA,
    );
    expect(sdkBuiltIns.MCP_TOOL_CONTENT_RESULT_SCHEMA).toEqual(
      original.MCP_TOOL_CONTENT_RESULT_SCHEMA,
    );
    expect(sdkBuiltIns.REPLY_INPUT_SCHEMA).toEqual(original.REPLY_INPUT_SCHEMA);
    expect(sdkBuiltIns.ERROR_SCHEMA).toEqual(original.ERROR_SCHEMA);
  });

  test.each([
    [[]],
    [[{ key: "approve", label: "Approve" }]],
    [
      [
        { key: "approve", label: "Approve", body: "optional" },
        { key: "reject", label: "Reject", body: "required" },
      ],
    ],
  ] as const)("decisionResultSchema agrees on %j", (actions) => {
    expect(sdkBuiltIns.decisionResultSchema(actions)).toEqual(
      original.decisionResultSchema(actions),
    );
  });
});

describe("SDK step-contract copy", () => {
  test.each([
    {},
    { repo: null, grants: null },
    { repo: { mode: "readOnly" } },
    { repo: { mode: "readWrite" } },
    { repo: { mode: "readOnly" }, grants: [{ action: "read" }] },
    { repo: { mode: "readOnly" }, grants: [{ action: "write" }] },
    { repo: { mode: "readOnly" }, grants: [] },
  ] as const)("stepHasSideEffects agrees on %j", (step) => {
    expect(sdkStepContract.stepHasSideEffects(step)).toBe(
      original.stepHasSideEffects(step),
    );
  });
});

describe("SDK node-id copy", () => {
  test("NODE_ID_PATTERN matches", () => {
    expect(sdkNodeId.NODE_ID_PATTERN.source).toBe(
      original.NODE_ID_PATTERN.source,
    );
  });
});

describe("SDK automation events copy", () => {
  test("constants match", () => {
    expect(sdkEvents.RULE_KEY_PATTERN.source).toBe(
      automations.RULE_KEY_PATTERN.source,
    );
    expect(sdkEvents.MAX_RULE_CONCURRENCY_GROUPS).toBe(
      automations.MAX_RULE_CONCURRENCY_GROUPS,
    );
    expect(sdkEvents.DEFAULT_INTEGRATION_CONCURRENCY).toEqual(
      automations.DEFAULT_INTEGRATION_CONCURRENCY,
    );
    expect(sdkEvents.AUTOMATION_EVENTS).toEqual(automations.AUTOMATION_EVENTS);
    expect(sdkEvents.GITHUB_AUTOMATION_EVENTS).toEqual(
      automations.GITHUB_AUTOMATION_EVENTS,
    );
  });

  test.each(automations.AUTOMATION_EVENTS)(
    "predicates agree on %s",
    (event) => {
      expect(sdkEvents.scopeOfEvent(event)).toBe(
        automations.scopeOfEvent(event),
      );
      expect(sdkEvents.eventHasChild(event)).toBe(
        automations.eventHasChild(event),
      );
      expect(sdkEvents.isIntegrationEvent(event)).toBe(
        automations.isIntegrationEvent(event),
      );
      expect(sdkEvents.eventHasWorkItem(event)).toBe(
        automations.eventHasWorkItem(event),
      );
    },
  );
});
