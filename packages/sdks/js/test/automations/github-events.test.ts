/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment -- @ts-expect-error cases are intentionally invalid */
import { describe, expect, expectTypeOf, test } from "bun:test";
import type { WebhookEventMap } from "@octokit/webhooks-types";
import { z } from "zod";
import {
  all,
  attach,
  concat,
  defineAutomation,
  equal,
  onEvent,
  skip,
  type EventContext,
} from "@scarn/sdk/automations";
import { automationDocumentSchema } from "@scarn/sdk/contracts/automation-document";
import { defineConcurrencyGroup } from "@scarn/sdk/definitions/concurrency-groups";
import { codeStep } from "@scarn/sdk/definitions/steps";
import {
  definePipeline,
  PipelineBuildError,
  succeed,
  type Placeholder,
} from "@scarn/sdk/pipelines";
import { reachedConcurrencyGroupHandles } from "../../src/definitions/concurrency-groups/define-concurrency-group";
import { eventContext } from "../../src/automations/event-context";
import { plan, research, triage, wayfinder } from "./fixtures/wayfinder";

const receive = codeStep({
  key: "receive-github",
  name: "Receive GitHub",
  inputSchema: z.object({ title: z.string(), repo: z.string() }),
  fn: () => ({}),
});

const investigate = definePipeline({
  key: "investigate-github",
  input: z.object({ title: z.string(), repo: z.string() }),
  start: (run) => research({ question: run.input.title }),
  flow: [research.next(succeed("done"))],
});

function typeOnly(run: () => void): void {
  void run;
}

describe("GitHub integration authoring", () => {
  test("rejects match all for GitHub rules at compile time and runtime", () => {
    expect(() => defineAutomation({
      key: "github", scope: "project",
      rules: [onEvent({
        key: "github", event: "integrations.github.issues",
        // @ts-expect-error GitHub rules only select the first matching route
        match: "all",
        routes: [{ to: skip }],
      })],
    })).toThrow('GitHub integration rules only support match: "first"');
  });
  test("compiles nested payload conditions, step and pipeline args, skip and concat", () => {
    const automation = defineAutomation({
      key: "github",
      scope: "project",
      rules: [
        onEvent({
          key: "failed-workflows",
          event: "integrations.github.workflow_run",
          conversation: (r) =>
            concat("gh:branch:", r.event.payload.workflow_run.head_branch),
          routes: [
            {
              when: (r) =>
                all(
                  equal(r.event.github.action, "completed"),
                  equal(r.event.payload.workflow_run.conclusion, "failure"),
                ),
              to: (r) =>
                receive({
                  title: r.event.payload.workflow_run.name,
                  repo: r.event.github.repo.fullName,
                }),
            },
            {
              when: (r) =>
                equal(r.event.payload.workflow_run.conclusion, "success"),
              to: (r) =>
                investigate({
                  title: r.event.payload.workflow_run.name,
                  repo: r.event.github.repo.fullName,
                }),
            },
          ],
          otherwise: skip,
        }),
      ],
    });
    const rule = automation.document.rules[0];
    expect(rule).toMatchObject({
      event: "integrations.github.workflow_run",
      concurrency: { max: 3, waiting: 20 },
      conversation: {
        key: {
          concat: [
            { value: "gh:branch:" },
            "event.payload.workflow_run.head_branch",
          ],
        },
      },
      next: {
        routes: [
          {
            kind: "step",
            to: "receive-github",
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
            args: {
              title: "event.payload.workflow_run.name",
              repo: "event.github.repo.fullName",
            },
          },
          {
            kind: "pipeline",
            to: "investigate-github",
            args: {
              title: "event.payload.workflow_run.name",
              repo: "event.github.repo.fullName",
            },
          },
        ],
        otherwise: { kind: "skip" },
      },
    });
    expect(automationDocumentSchema.parse(automation.document)).toEqual(
      automation.document,
    );
  });

  test("supports literal/ref conversations and retains named group handles", () => {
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
          key: "issues",
          event: "integrations.github.issues",
          concurrency: [group, { max: 1, waiting: 0 }],
          conversation: (r) => r.event.github.deliveryId,
          to: plan,
        }),
        onEvent({
          key: "comments",
          event: "integrations.github.issue_comment",
          concurrency: group,
          conversation: "shared-thread",
          to: triage,
        }),
      ],
    });
    expect(automation.document.rules[0]).toMatchObject({
      concurrency: { max: 1, waiting: 0 },
      concurrencyGroups: ["github"],
      conversation: { key: "event.github.deliveryId" },
      next: { routes: [{ kind: "step", to: "plan" }] },
    });
    expect(automation.document.rules[1]).toMatchObject({
      concurrency: { max: 3, waiting: 20 },
      conversation: { key: { value: "shared-thread" } },
      next: { routes: [{ kind: "pipeline", to: "triage" }] },
    });
    expect(reachedConcurrencyGroupHandles(automation)).toEqual([group]);
    expect(automationDocumentSchema.parse(automation.document)).toEqual(
      automation.document,
    );
  });

  test("infers payloads separately for every supported event", () => {
    const rules = [
      onEvent({
        key: "issues",
        event: "integrations.github.issues",
        to: (r) => {
          expectTypeOf(r.event.payload).toEqualTypeOf<
            Placeholder<WebhookEventMap["issues"]>
          >();
          expectTypeOf(r.event.payload.issue.title).toEqualTypeOf<
            Placeholder<string>
          >();
          expectTypeOf(r.event.github.event).toEqualTypeOf<
            Placeholder<"issues">
          >();
          return skip;
        },
      }),
      onEvent({
        key: "comments",
        event: "integrations.github.issue_comment",
        to: (r) => {
          expectTypeOf(r.event.payload).toEqualTypeOf<
            Placeholder<WebhookEventMap["issue_comment"]>
          >();
          expectTypeOf(r.event.payload.comment.body).toEqualTypeOf<
            Placeholder<string>
          >();
          return skip;
        },
      }),
      onEvent({
        key: "prs",
        event: "integrations.github.pull_request",
        to: (r) => {
          expectTypeOf(r.event.payload).toEqualTypeOf<
            Placeholder<WebhookEventMap["pull_request"]>
          >();
          return skip;
        },
      }),
      onEvent({
        key: "checks",
        event: "integrations.github.check_suite",
        to: (r) => {
          expectTypeOf(r.event.payload).toEqualTypeOf<
            Placeholder<WebhookEventMap["check_suite"]>
          >();
          return skip;
        },
      }),
      onEvent({
        key: "workflows",
        event: "integrations.github.workflow_run",
        to: (r) => {
          expectTypeOf(r.event.payload).toEqualTypeOf<
            Placeholder<WebhookEventMap["workflow_run"]>
          >();
          return skip;
        },
      }),
    ];
    expect(
      defineAutomation({ key: "types", scope: "project", rules }).document
        .rules,
    ).toHaveLength(5);
    typeOnly(() => {
      onEvent({
        key: "no-attach",
        event: "integrations.github.issues",
        // @ts-expect-error integration rules have no work item to attach to
        to: attach(wayfinder),
      });
      onEvent({
        key: "no-work-item",
        event: "integrations.github.issues",
        // @ts-expect-error integration contexts have no workItem
        to: (r) => plan().on(r.workItem),
      });
      onEvent({
        key: "no-wrong-payload",
        event: "integrations.github.workflow_run",
        // @ts-expect-error workflow payloads have no issue
        to: (r) => research({ question: r.event.payload.issue.title }),
      });
    });
  });

  test("rejects attach and .on even for untyped callers", () => {
    const context = eventContext(
      "workItem.ready",
    ) as EventContext<"workItem.ready">;
    for (const to of [
      attach(wayfinder),
      plan().on(context.workItem),
      triage().on(context.workItem),
    ]) {
      expect(() =>
        defineAutomation({
          key: "bad",
          scope: "project",
          rules: [
            onEvent({
              key: "bad",
              event: "integrations.github.issues",
              to: to as typeof skip,
            }),
          ],
        }),
      ).toThrow(PipelineBuildError);
    }
  });

  test("validates integration concurrency and forbidden schedule settings", () => {
    const group = defineConcurrencyGroup({
      key: "github",
      per: "project",
      max: 1,
      waiting: 0,
    });
    for (const options of [
      { concurrency: { max: 0, waiting: 0 } },
      { concurrency: [group, group] },
      {
        concurrency: [
          { max: 1, waiting: 0 },
          { max: 2, waiting: 1 },
        ],
      },
      { cron: "@daily" },
      { timezone: "UTC" },
    ]) {
      expect(() =>
        defineAutomation({
          key: "bad",
          scope: "project",
          rules: [
            onEvent({
              ...options,
              key: "bad",
              event: "integrations.github.issues",
              to: skip,
            } as Parameters<typeof onEvent<"integrations.github.issues">>[0]),
          ],
        }),
      ).toThrow(PipelineBuildError);
    }
  });
});
