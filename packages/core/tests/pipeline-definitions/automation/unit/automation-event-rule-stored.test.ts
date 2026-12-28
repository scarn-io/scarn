import { describe, expect } from "bun:test";
import { readStoredEventRuleConcurrencyKey } from "@/pipeline-definitions/automation/contracts/automation-event-rule-stored";
import { concurrentTest } from "tests/utils";
import fixture from "../fixtures/event-rules/concurrency-key.json";

describe("automation event rule concurrency key stored read", () => {
  concurrentTest("reads the fixture as stored", () => {
    const read = readStoredEventRuleConcurrencyKey(fixture.concurrencyKeyJson);
    if (!read.success) throw new Error(read.reason);
    expect<object | string | null>(read.value).toEqual(
      fixture.concurrencyKeyJson,
    );
  });

  concurrentTest("null reads as no key", () => {
    const read = readStoredEventRuleConcurrencyKey(null);
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toBeNull();
  });

  concurrentTest("reads ref and literal keys", () => {
    for (const key of ["event.payload.issue.node_id", { value: "all" }]) {
      const read = readStoredEventRuleConcurrencyKey(key);
      if (!read.success) throw new Error(read.reason);
      expect<object | string | null>(read.value).toEqual(key);
    }
  });

  concurrentTest("a broken key is unreadable", () => {
    expect(readStoredEventRuleConcurrencyKey({ concat: [1] }).success).toBe(
      false,
    );
  });
});
