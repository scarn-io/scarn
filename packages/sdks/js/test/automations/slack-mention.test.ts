/**
 * `slack.mention` rules: `onEvent("slack.mention")` compiles `r.mention` and
 * `r.thread` refs to pipeline args and `when` conditions, and both
 * `defineAutomation` and `automationDocumentSchema` reject the targets a
 * slack.mention rule can't have (steps, `attach`, `on`).
 */
import { describe, expect, test } from "bun:test";
import { z } from "zod";
import {
  definePipeline,
  equal,
  PipelineBuildError,
  succeed,
} from "@scarn/sdk/pipelines";
import {
  attach,
  defineAutomation,
  onEvent,
  skip,
  type AutomationDefinition,
} from "@scarn/sdk/automations";
import {
  automationDocumentSchema,
  eventHasWorkItem,
  schedulesOf,
} from "@scarn/sdk/contracts/automation-document";
import { plan, research, triage, wayfinder } from "./fixtures/wayfinder";

const slackRequest = definePipeline({
  key: "slack-request",
  input: z.object({ request: z.string(), threadKey: z.string() }),
  start: (run) => research({ question: run.input.request }),
  flow: [research.next(succeed("done"))],
});

function buildError(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof PipelineBuildError) {
      return error.issues.map((issue) => `${issue.pointer}: ${issue.message}`);
    }
    throw error;
  }
  throw new Error("expected a build error");
}

function untyped(config: object): AutomationDefinition {
  return defineAutomation(config as Parameters<typeof defineAutomation>[0]);
}

describe("slack.mention rules", () => {
  test("canonical Slack authoring preserves legacy compiled output", () => {
    const automation = defineAutomation({
      key: "canonical-slack",
      scope: "project",
      rules: [
        onEvent({
          key: "mentions",
          event: "integrations.slack.mention",
          routes: [
            {
              when: (r) => equal(r.thread.isNew, true),
              to: (r) =>
                slackRequest({
                  request: r.mention.text,
                  threadKey: r.thread.key,
                }),
            },
          ],
          otherwise: skip,
        }),
      ],
    });
    expect(automation.document.rules[0]?.event).toBe("integrations.slack.mention");
    expect(automationDocumentSchema.parse(automation.document)).toEqual(
      automation.document,
    );
    expect(() =>
      defineAutomation({
        key: "bad-canonical-slack",
        scope: "project",
        rules: [
          onEvent({
            key: "mentions",
            event: "integrations.slack.mention",
            // @ts-expect-error canonical Slack rules cannot start steps
            to: plan,
          }),
        ],
      }),
    ).toThrow(PipelineBuildError);
  });

  test("is about no work item", () => {
    expect(eventHasWorkItem("slack.mention")).toBe(false);
    expect(eventHasWorkItem("schedule")).toBe(false);
    expect(eventHasWorkItem("workItem.ready")).toBe(true);
  });

  test("compiles a pipeline target with r.mention and r.thread args", () => {
    const automation = defineAutomation({
      key: "slack",
      scope: "project",
      rules: [
        onEvent({
          key: "answer-mentions",
          event: "slack.mention",
          to: (r) =>
            slackRequest({ request: r.mention.text, threadKey: r.thread.key }),
        }),
      ],
    });
    expect(automation.document).toEqual({
      kind: "automation",
      schemaVersion: 1,
      key: "slack",
      scope: "project",
      rules: [
        {
          key: "answer-mentions",
          event: "integrations.slack.mention",
          next: {
            routes: [
              {
                kind: "pipeline",
                to: "slack-request",
                args: {
                  request: "event.mention.text",
                  threadKey: "event.thread.key",
                },
              },
            ],
          },
        },
      ],
    });
    expect(
      automationDocumentSchema.safeParse(automation.document).success,
    ).toBe(true);
    expect(schedulesOf(automation.document)).toEqual([]);
  });

  test("compiles when conditions over r.thread and r.mention, bare pipelines and skip", () => {
    const automation = defineAutomation({
      key: "slack",
      scope: "project",
      rules: [
        onEvent({
          key: "answer-mentions",
          event: "slack.mention",
          routes: [
            { when: (r) => equal(r.thread.channelName, "ops"), to: skip },
            { when: (r) => equal(r.thread.isNew, true), to: triage },
            {
              when: (r) => equal(r.mention.userName, "dana"),
              to: (r) =>
                slackRequest({
                  request: r.mention.text,
                  threadKey: r.thread.key,
                }),
            },
          ],
          otherwise: skip,
        }),
      ],
    });
    const rule = automation.document.rules[0];
    expect(rule?.next.routes.map((route) => route.when)).toEqual([
      { path: "event.thread.channelName", op: "equal", value: "ops" },
      { path: "event.thread.isNew", op: "equal", value: true },
      { path: "event.mention.userName", op: "equal", value: "dana" },
    ]);
    expect(rule?.next.routes.map((route) => route.kind)).toEqual([
      "skip",
      "pipeline",
      "pipeline",
    ]);
    expect(rule?.next.otherwise).toEqual({ kind: "skip" });
    expect(
      automationDocumentSchema.safeParse(automation.document).success,
    ).toBe(true);
  });

  test("steps, attach and .on(...) are build errors", () => {
    const errors = buildError(() =>
      untyped({
        key: "x",
        scope: "project",
        rules: [
          onEvent({
            key: "m",
            event: "slack.mention",
            match: "all",
            routes: [
              { to: plan as never },
              { to: attach(wayfinder) as never },
              {
                to: ((r: { workItem: object }) =>
                  triage.on(r.workItem as never)) as never,
              },
            ],
          } as never),
        ],
      }),
    );
    expect(errors).toHaveLength(3);
    expect(errors[0]).toContain(
      "/rules/0/next/routes/0: a slack.mention rule can't start a step",
    );
    expect(errors[1]).toContain(
      "/rules/0/next/routes/1: a slack.mention rule can't attach(...) an automation",
    );
    expect(errors[2]).toStartWith("/rules/0/next/routes/2: ");
  });

  test("schedule options and a work-item scope are build errors", () => {
    expect(
      buildError(() =>
        untyped({
          key: "x",
          scope: "project",
          rules: [
            onEvent({
              key: "m",
              event: "slack.mention",
              cron: "@daily",
              to: skip,
            } as never),
          ],
        }),
      ),
    ).toEqual([
      '/rules/0/cron: only a "schedule" rule takes cron, timezone and concurrency; "slack.mention" rules start when the event happens',
    ]);
    expect(
      buildError(() =>
        untyped({
          key: "x",
          scope: "workItem",
          rules: [
            onEvent({ key: "m", event: "slack.mention", to: skip } as never),
          ],
        }),
      ),
    ).toHaveLength(1);
  });
});

describe("automationDocumentSchema slack.mention rules", () => {
  const project = (rules: object[], scope = "project") => ({
    kind: "automation",
    schemaVersion: 1,
    key: "k",
    scope,
    rules,
  });
  const mention = (target: object, fields: object = {}) => ({
    key: "m",
    event: "slack.mention",
    ...fields,
    next: { routes: [target] },
  });
  const issues = (input: object) =>
    automationDocumentSchema
      .safeParse(input)
      .error?.issues.map((issue) => issue.path.join("/")) ?? [];

  test("accepts pipeline and skip targets", () => {
    expect(
      issues(
        project([
          mention({
            kind: "pipeline",
            to: "slack-request",
            args: { request: "event.mention.text" },
          }),
          { ...mention({ kind: "skip" }), key: "n" },
        ]),
      ),
    ).toEqual([]);
  });

  test.each([
    ["a step", { kind: "step", to: "s" }, "rules/0/next/routes/0/kind"],
    [
      "an attach",
      { kind: "attach", automation: "a" },
      "rules/0/next/routes/0/kind",
    ],
    [
      "a pipeline on a work item",
      { kind: "pipeline", to: "p", on: "workItem" },
      "rules/0/next/routes/0/on",
    ],
  ])("rejects %s", (_name, target, path) => {
    expect(issues(project([mention(target)]))).toEqual([path]);
  });

  test("rejects schedule fields and a work-item scope", () => {
    expect(
      automationDocumentSchema.safeParse(
        project([mention({ kind: "skip" }, { cron: "@daily" })]),
      ).success,
    ).toBe(false);
    expect(issues(project([mention({ kind: "skip" })], "workItem"))).toEqual([
      "rules/0/event",
    ]);
  });
});
