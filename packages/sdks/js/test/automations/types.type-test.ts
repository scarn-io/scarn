/**
 * Type-only tests for automations: `bun test` doesn't run this file, but the
 * SDK `typecheck` does, and fails if any `@ts-expect-error` stops being an
 * error.
 */
import { expectTypeOf } from "bun:test";
import {
  defineAutomation,
  onEvent,
  type AutomationDefinition,
} from "@scarn/sdk/automations";
import { plan, wayfinder } from "./fixtures/wayfinder";

// defineAutomation keeps its scope
{
  expectTypeOf(wayfinder).toEqualTypeOf<AutomationDefinition<"workItem">>();
}

// the scope limits the events
{
  defineAutomation({
    key: "a",
    scope: "workItem",
    rules: [
      // @ts-expect-error workItem.created is a project event
      onEvent({ key: "a", event: "workItem.created", to: plan }),
    ],
  });
  defineAutomation({
    key: "b",
    scope: "project",
    rules: [
      // @ts-expect-error child.ready is a work-item event
      onEvent({ key: "b", event: "child.ready", to: plan }),
    ],
  });
  // @ts-expect-error not an event
  onEvent({ key: "child-reopened", event: "child.reopened", to: plan });
  // @ts-expect-error a rule's key is required
  onEvent({ event: "child.ready", to: plan });
  // @ts-expect-error scope is required
  defineAutomation({ key: "c", rules: [] });
}
