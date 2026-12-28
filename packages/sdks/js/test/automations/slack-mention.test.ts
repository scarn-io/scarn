/**
 * `slack.mention` rules: `onEvent("slack.mention")` compiles `r.event.slack`
 * and `r.event.payload` refs to step and pipeline args and `when`
 * conditions, takes `conversation` and `concurrency` like GitHub rules, and
 * both `defineAutomation` and `automationDocumentSchema` reject the targets
 * a rule about no work item can't have (`attach`, `on`).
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
  concat,
  defineAutomation,
  onEvent,
  skip,
  type AutomationDefinition,
  type EventContext,
} from "@scarn/sdk/automations";
import {
  automationDocumentSchema,
  eventHasWorkItem,
  schedulesOf,
} from "@scarn/sdk/contracts/automation-document";
import { plan, research, triage, wayfinder } from "./fixtures/wayfinder";

const slackRequest = definePipeline({
  key: "slack-request",
  input: z.object({ request: z.string(), threadTs: z.string() }),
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
  test("canonical Slack authoring compiles and starts steps", () => {
    const automation = defineAutomation({
      key: "canonical-slack",
      scope: "project",
      rules: [
        onEvent({
          key: "mentions",
          event: "integrations.slack.mention",
          routes: [
            {
              when: (r) => equal(r.event.slack.channelId, "C1"),
              to: (r) =>
                slackRequest({
                  request: r.event.slack.text,
                  threadTs: r.event.slack.threadTs,
                }),
            },
          ],
          otherwise: plan,
        }),
      ],
    });
    expect(automation.document.rules[0]?.event).toBe("integrations.slack.mention");
    expect(automation.document.rules[0]?.next.otherwise).toEqual({
      kind: "step",
      to: "plan",
    });
    expect(automationDocumentSchema.parse(automation.document)).toEqual(
      automation.document,
    );
  });

  test("is about no work item", () => {
    expect(eventHasWorkItem("slack.mention")).toBe(false);
    expect(eventHasWorkItem("schedule")).toBe(false);
    expect(eventHasWorkItem("workItem.ready")).toBe(true);
  });

  test("compiles a pipeline target with r.event.slack args and the default concurrency", () => {
    const automation = defineAutomation({
      key: "slack",
      scope: "project",
      rules: [
        onEvent({
          key: "answer-mentions",
          event: "slack.mention",
          to: (r) =>
            slackRequest({
              request: r.event.slack.text,
              threadTs: r.event.slack.threadTs,
            }),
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
          concurrency: { max: 3, waiting: 20 },
          next: {
            routes: [
              {
                kind: "pipeline",
                to: "slack-request",
                args: {
                  request: "event.slack.text",
                  threadTs: "event.slack.threadTs",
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

  test("compiles when conditions over r.event.slack, bare pipelines and skip", () => {
    const automation = defineAutomation({
      key: "slack",
      scope: "project",
      rules: [
        onEvent({
          key: "answer-mentions",
          event: "slack.mention",
          routes: [
            { when: (r) => equal(r.event.slack.channelId, "C1"), to: skip },
            { when: (r) => equal(r.event.slack.ts, "1.0"), to: triage },
            {
              when: (r) => equal(r.event.slack.userId, "U1"),
              to: (r) =>
                slackRequest({
                  request: r.event.slack.text,
                  threadTs: r.event.slack.threadTs,
                }),
            },
          ],
          otherwise: skip,
        }),
      ],
    });
    const rule = automation.document.rules[0];
    expect(rule?.next.routes.map((route) => route.when)).toEqual([
      { path: "event.slack.channelId", op: "equal", value: "C1" },
      { path: "event.slack.ts", op: "equal", value: "1.0" },
      { path: "event.slack.userId", op: "equal", value: "U1" },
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

  test("compiles conversation and a keyed concurrency", () => {
    const thread = (r: EventContext<"integrations.slack.mention">) =>
      concat("slack:", r.event.slack.channelId, ":", r.event.slack.threadTs);
    const automation = defineAutomation({
      key: "slack",
      scope: "project",
      rules: [
        onEvent({
          key: "mentions",
          event: "integrations.slack.mention",
          conversation: thread,
          concurrency: { max: 1, waiting: 10, key: thread },
          to: plan,
        }),
      ],
    });
    const key = {
      concat: [
        { value: "slack:" },
        "event.slack.channelId",
        { value: ":" },
        "event.slack.threadTs",
      ],
    };
    expect(automation.document.rules[0]).toMatchObject({
      conversation: { key },
      concurrency: { max: 1, waiting: 10, key },
    });
    expect(
      automationDocumentSchema.safeParse(automation.document).success,
    ).toBe(true);
  });

  test("attach and .on(...) are build errors", () => {
    const errors = buildError(() =>
      untyped({
        key: "x",
        scope: "project",
        rules: [
          onEvent({
            key: "m",
            event: "slack.mention",
            routes: [
              {
                when: (r: { event: { slack: { channelId: never } } }) =>
                  equal(r.event.slack.channelId, "C1"),
                to: attach(wayfinder) as never,
              },
              {
                when: (r: { event: { slack: { channelId: never } } }) =>
                  equal(r.event.slack.channelId, "C2"),
                to: ((r: { workItem: object }) =>
                  triage.on(r.workItem as never)) as never,
              },
            ],
          } as never),
        ],
      }),
    );
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain(
      "/rules/0/next/routes/0: a slack.mention rule can't attach(...) an automation",
    );
    expect(errors[1]).toStartWith("/rules/0/next/routes/1: ");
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
    ).toEqual(["/rules/0/cron: integration rules take no cron or timezone"]);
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

  test("accepts step, pipeline and skip targets", () => {
    expect(
      issues(
        project([
          mention({
            kind: "pipeline",
            to: "slack-request",
            args: { request: "event.slack.text" },
          }),
          { ...mention({ kind: "skip" }), key: "n" },
          { ...mention({ kind: "step", to: "s" }), key: "o" },
        ]),
      ),
    ).toEqual([]);
  });

  test("fills in the default concurrency", () => {
    const parsed = automationDocumentSchema.parse(
      project([mention({ kind: "skip" })]),
    );
    expect(parsed.rules[0]).toMatchObject({
      event: "integrations.slack.mention",
      concurrency: { max: 3, waiting: 20 },
    });
  });

  test.each([
    [
      "an attach",
      { kind: "attach", automation: "a" },
      "rules/0/next/routes/0/kind",
    ],
    [
      "a pipeline on a work item",
      { kind: "pipeline", to: "p", on: "workItem" },
      "rules/0/next/routes/0",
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
