/** `automationDocumentSchema` rejects automation documents that don't fit. */
import { describe, expect, test } from "bun:test";
import { automationDocumentSchema } from "@scarn/sdk/contracts/automation-document";

describe("automationDocumentSchema", () => {
  const base = { kind: "automation", schemaVersion: 1, key: "k" } as const;

  test("rejects events, attach and child targets that don't fit", () => {
    const result = automationDocumentSchema.safeParse({
      ...base,
      scope: "workItem",
      rules: [
        {
          key: "work-item-created",
          event: "workItem.created",
          next: { routes: [{ kind: "attach", automation: "a" }] },
        },
        {
          key: "self-attached",
          event: "self.attached",
          next: { routes: [{ kind: "step", to: "s", on: "child" }] },
        },
      ],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path.join("/"))).toEqual([
      "rules/0/event",
      "rules/0/next",
      "rules/1/next",
    ]);
  });

  const skipRule = (key?: string) => ({
    ...(key === undefined ? {} : { key }),
    event: "child.ready",
    next: { routes: [{ kind: "skip" }] },
  });

  test("rejects a rule without a key", () => {
    const result = automationDocumentSchema.safeParse({
      ...base,
      scope: "workItem",
      rules: [skipRule()],
    });
    expect(result.error?.issues.map((issue) => issue.path.join("/"))).toEqual([
      "rules/0/key",
    ]);
  });

  test("rejects a rule key with other characters", () => {
    expect(
      automationDocumentSchema.safeParse({
        ...base,
        scope: "workItem",
        rules: [skipRule("poll acme")],
      }).success,
    ).toBe(false);
  });

  test("rejects two rules with the same key", () => {
    const result = automationDocumentSchema.safeParse({
      ...base,
      scope: "workItem",
      rules: [skipRule("a"), skipRule("b"), skipRule("a")],
    });
    expect(result.error?.issues).toMatchObject([
      {
        path: ["rules", 2, "key"],
        message:
          'Another rule already has the key "a"; rule keys must be unique within an automation',
      },
    ]);
  });

  test("rejects an otherwise with a when", () => {
    expect(
      automationDocumentSchema.safeParse({
        ...base,
        scope: "workItem",
        rules: [
          {
            key: "child-ready",
            event: "child.ready",
            next: {
              routes: [{ kind: "skip" }],
              otherwise: {
                kind: "skip",
                when: { path: "event.label", op: "exists" },
              },
            },
          },
        ],
      }).success,
    ).toBe(false);
  });
});
