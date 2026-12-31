import { describe, expect, test } from "bun:test";
import { InvariantViolationError } from "@/lib/errors";
import { OutboxHandlerRegistry } from "@/lib/outbox/outbox-handler-registry";
import {
  createFakeEchoHandler,
  TEST_ECHO_TOPIC,
} from "tests/support/outbox-test-echo-topic";

describe("OutboxHandlerRegistry", () => {
  test("finds a registered handler by topic", () => {
    const registry = new OutboxHandlerRegistry();
    const handler = createFakeEchoHandler();
    registry.register(handler);
    expect(registry.get(TEST_ECHO_TOPIC)?.topic).toBe(TEST_ECHO_TOPIC);
    expect(registry.get("unknown.topic")).toBeUndefined();
    expect(registry.topics()).toEqual([TEST_ECHO_TOPIC]);
  });

  test("throws when a topic is registered twice", () => {
    const registry = new OutboxHandlerRegistry();
    registry.register(createFakeEchoHandler());
    expect(() => {
      registry.register(createFakeEchoHandler());
    }).toThrow(InvariantViolationError);
  });
});
