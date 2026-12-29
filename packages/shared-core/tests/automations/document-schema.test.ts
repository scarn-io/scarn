/** `automationDocumentSchema` rejects automation documents that don't fit. */
import { describe, expect, test } from "bun:test";
import {
  automationDocumentJsonSchema,
  automationDocumentSchema,
  DEFAULT_INTEGRATION_CONCURRENCY,
  eventHasWorkItem,
  GITHUB_AUTOMATION_EVENTS,
  integrationEventRuleSchema,
  type IntegrationEventRule,
  MAX_RULE_CONCURRENCY_GROUPS,
  MAX_SCHEDULE_CONCURRENCY_GROUPS,
  scopeOfEvent,
} from "../../src/automations";

describe("automationDocumentSchema", () => {
  const base = { kind: "automation", schemaVersion: 1, key: "k" } as const;

  test.each(GITHUB_AUTOMATION_EVENTS)(
    "round trips %s with integration concurrency defaults",
    (event) => {
      const document = automationDocumentSchema.parse({
        ...base,
        scope: "project",
        rules: [
          {
            key: "github",
            event,
            next: { routes: [{ kind: "step", to: "triage" }] },
          },
        ],
      });
      expect(document.rules[0]).toMatchObject({
        event,
        concurrency: { max: 3, waiting: 20 },
      });
      expect(DEFAULT_INTEGRATION_CONCURRENCY).toEqual({ max: 3, waiting: 20 });
      expect(
        automationDocumentSchema.parse(JSON.parse(JSON.stringify(document))),
      ).toEqual(document);
      expect(scopeOfEvent(event)).toBe("project");
      expect(eventHasWorkItem(event)).toBe(false);
    },
  );

  test("preserves nested payload conditions, args and integration settings", () => {
    const rule = {
      key: "ci",
      event: "integrations.github.workflow_run",
      concurrency: { max: 2, waiting: 10 },
      concurrencyGroups: ["github"],
      conversation: { key: "event.payload.workflow_run.head_branch" },
      next: {
        routes: [
          {
            when: {
              all: [
                {
                  path: "event.github.action",
                  op: "equal",
                  value: "completed",
                },
                {
                  path: "event.payload.workflow_run.conclusion",
                  op: "equal",
                  value: "failure",
                },
              ],
            },
            kind: "pipeline",
            to: "triage",
            args: { run: "event.payload.workflow_run" },
          },
        ],
        otherwise: { kind: "skip" },
      },
    } satisfies IntegrationEventRule;
    expect(integrationEventRuleSchema.parse(rule)).toEqual(rule);
    expect(
      automationDocumentSchema.parse({
        ...base,
        scope: "project",
        rules: [rule],
      }).rules,
    ).toEqual([rule]);
    expect(MAX_RULE_CONCURRENCY_GROUPS).toBe(1);
    expect(MAX_SCHEDULE_CONCURRENCY_GROUPS).toBe(MAX_RULE_CONCURRENCY_GROUPS);
  });

  test("round trips a Slack mention rule and rejects the old slack.mention name", () => {
    const rule = (event: string) => ({
      ...base,
      scope: "project",
      rules: [
        {
          key: "mention",
          event,
          next: { routes: [{ kind: "pipeline", to: "reply" }] },
        },
      ],
    });
    const document = automationDocumentSchema.parse(
      rule("integrations.slack.mention"),
    );
    expect(document.rules[0]?.event).toBe("integrations.slack.mention");
    expect(
      automationDocumentSchema.parse(JSON.parse(JSON.stringify(document))),
    ).toEqual(document);
    expect(eventHasWorkItem("integrations.slack.mention")).toBe(false);
    expect(
      automationDocumentSchema.safeParse(rule("slack.mention")).success,
    ).toBe(false);
  });

  test.each(GITHUB_AUTOMATION_EVENTS)("%s rejects match all", (event) => {
    const rule = {
      key: "github",
      event,
      next: { match: "all", routes: [{ kind: "skip" }] },
    };
    expect(integrationEventRuleSchema.safeParse(rule).success).toBe(false);
    expect(
      integrationEventRuleSchema.safeParse({
        ...rule,
        next: { ...rule.next, match: "first" },
      }).success,
    ).toBe(true);
  });

  test("exposes new integration inputs in JSON Schema", () => {
    const json = JSON.stringify(automationDocumentJsonSchema());
    for (const event of GITHUB_AUTOMATION_EVENTS) {
      expect(json).toContain(event);
    }
    expect(json).toContain("integrations.slack.mention");
  });

  test("rejects unsupported GitHub events and work-item scope", () => {
    for (const [scope, event] of [
      ["project", "integrations.github.push"],
      ["workItem", "integrations.github.issues"],
    ]) {
      expect(
        automationDocumentSchema.safeParse({
          ...base,
          scope,
          rules: [
            { key: "github", event, next: { routes: [{ kind: "skip" }] } },
          ],
        }).success,
      ).toBe(false);
    }
  });

  test("rejects attach targets and work-item subjects on integration events", () => {
    for (const target of [
      { kind: "attach", automation: "a" },
      { kind: "step", to: "s", on: "workItem" },
      { kind: "pipeline", to: "p", on: "child" },
    ]) {
      for (const next of [
        { routes: [target] },
        { routes: [{ kind: "skip" }], otherwise: target },
      ]) {
        expect(
          automationDocumentSchema.safeParse({
            ...base,
            scope: "project",
            rules: [
              { key: "github", event: GITHUB_AUTOMATION_EVENTS[0], next },
            ],
          }).success,
        ).toBe(false);
      }
    }
  });

  test("validates integration concurrency limits", () => {
    for (const concurrency of [
      { max: 0, waiting: 20 },
      { max: 1.5, waiting: 20 },
      { max: 3, waiting: -1 },
      { max: 3, waiting: 0.5 },
    ]) {
      expect(
        integrationEventRuleSchema.safeParse({
          key: "github",
          event: GITHUB_AUTOMATION_EVENTS[0],
          concurrency,
          next: { routes: [{ kind: "skip" }] },
        }).success,
      ).toBe(false);
    }
  });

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
