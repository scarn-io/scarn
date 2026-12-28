import { describe, expect, test } from "bun:test";
import {
  concat,
  defineAutomation,
  onEvent,
  skip,
} from "@scarn/sdk/automations";
import { automationDocumentSchema } from "@scarn/sdk/contracts/automation-document";
import { defineConcurrencyGroup } from "@scarn/sdk/definitions/concurrency-groups";
import { plan, triage } from "./fixtures/wayfinder";

describe("integration rule concurrency keys", () => {
  test("compiles concurrency keys from strings, refs and concat", () => {
    const group = defineConcurrencyGroup({
      key: "github",
      per: "project",
      max: 2,
      waiting: 4,
    });
    const automation = defineAutomation({
      key: "github",
      scope: "project",
      rules: [
        onEvent({
          key: "literal",
          event: "integrations.github.issues",
          concurrency: { max: 1, waiting: 0, key: "everyone" },
          to: skip,
        }),
        onEvent({
          key: "ref",
          event: "integrations.github.pull_request",
          concurrency: [
            group,
            {
              max: 1,
              waiting: 2,
              key: (r) => r.event.payload.pull_request.node_id,
            },
          ],
          to: plan,
        }),
        onEvent({
          key: "concat",
          event: "integrations.github.issue_comment",
          concurrency: {
            max: 1,
            waiting: 5,
            key: (r) =>
              concat(
                r.event.github.repo.fullName,
                "#",
                r.event.payload.issue.node_id,
              ),
          },
          conversation: (r) => r.event.payload.issue.node_id,
          to: triage,
        }),
      ],
    });
    expect(
      automation.document.rules.map((rule): unknown =>
        "concurrency" in rule ? rule.concurrency : undefined,
      ),
    ).toEqual([
      { max: 1, waiting: 0, key: { value: "everyone" } },
      { max: 1, waiting: 2, key: "event.payload.pull_request.node_id" },
      {
        max: 1,
        waiting: 5,
        key: {
          concat: [
            "event.github.repo.fullName",
            { value: "#" },
            "event.payload.issue.node_id",
          ],
        },
      },
    ]);
    expect(automation.document.rules[1]).toMatchObject({
      concurrencyGroups: ["github"],
    });
    expect(automation.document.rules[2]).toMatchObject({
      conversation: { key: "event.payload.issue.node_id" },
    });
    expect(automationDocumentSchema.parse(automation.document)).toEqual(
      automation.document,
    );
  });

  test("rejects a concurrency key that isn't a string, ref or concat", () => {
    expect(() =>
      defineAutomation({
        key: "bad",
        scope: "project",
        rules: [
          onEvent({
            key: "bad",
            event: "integrations.github.issues",
            // @ts-expect-error a key is a string, a string ref or concat(...)
            concurrency: { max: 1, waiting: 0, key: () => 42 },
            to: skip,
          }),
        ],
      }),
    ).toThrow("concurrency.key must return a string");
  });

  test("schedules take no concurrency key", () => {
    expect(() =>
      defineAutomation({
        key: "nightly",
        scope: "project",
        rules: [
          onEvent({
            key: "nightly",
            event: "schedule",
            cron: "@daily",
            concurrency: { max: 1, waiting: 0, key: "all" },
            to: skip,
          }),
        ],
      }),
    ).toThrow('takes no "key"');
    const parsed = automationDocumentSchema.safeParse({
      kind: "automation",
      schemaVersion: 1,
      key: "nightly",
      scope: "project",
      rules: [
        {
          key: "nightly",
          event: "schedule",
          cron: "@daily",
          concurrency: { max: 1, waiting: 0, key: "event.schedule.key" },
          next: { routes: [{ kind: "skip" }] },
        },
      ],
    });
    expect(parsed.success).toBe(false);
  });
});
