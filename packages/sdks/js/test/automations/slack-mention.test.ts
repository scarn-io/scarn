/**
 * Slack mention rules: `onEvent("integrations.slack.mention")` compiles `r.event.slack`
 * and `r.event.payload` refs to step and pipeline args and `when`
 * conditions, takes `conversation` and `concurrency` like GitHub rules, and
 * `defineAutomation` rejects the targets a rule about no work item can't
 * have (`attach`, `on`). shared-core's `document-schema.slack-mention.test.ts`
 * checks the document schema.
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

describe("Slack mention rules", () => {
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
  });

  test("compiles a pipeline target with r.event.slack args and the default concurrency", () => {
    const automation = defineAutomation({
      key: "slack",
      scope: "project",
      rules: [
        onEvent({
          key: "answer-mentions",
          event: "integrations.slack.mention",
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
  });

  test("compiles when conditions over r.event.slack, bare pipelines and skip", () => {
    const automation = defineAutomation({
      key: "slack",
      scope: "project",
      rules: [
        onEvent({
          key: "answer-mentions",
          event: "integrations.slack.mention",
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
  });

  test("attach and .on(...) are build errors", () => {
    const errors = buildError(() =>
      untyped({
        key: "x",
        scope: "project",
        rules: [
          onEvent({
            key: "m",
            event: "integrations.slack.mention",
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
      "/rules/0/next/routes/0: a integrations.slack.mention rule can't attach(...) an automation",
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
              event: "integrations.slack.mention",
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
            onEvent({ key: "m", event: "integrations.slack.mention", to: skip } as never),
          ],
        }),
      ),
    ).toHaveLength(1);
  });
});
