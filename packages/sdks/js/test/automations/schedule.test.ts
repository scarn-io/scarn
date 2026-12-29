/**
 * `schedule` rules: `onEvent("schedule")` compiles cron, timezone,
 * concurrency and `r.schedule` refs, and `defineAutomation` rejects what a
 * schedule rule can't have. Cron syntax, timezones and limits are the
 * format's rules: shared-core's `document-schema.schedule.test.ts` and
 * `validate.schedule.test.ts` check them.
 */
import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { defineCodeStep } from "@scarn/sdk/steps";
import {
  definePipeline,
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
import { plan, research, triage, wayfinder } from "./fixtures/wayfinder";

const poll = defineCodeStep({
  key: "poll-acme-api",
  name: "Poll Acme",
  inputSchema: z.object({
    since: z.string().nullable(),
    until: z.string(),
  }),
  fn: () => ({}),
});

const investigate = definePipeline({
  key: "investigate",
  input: z.object({ ticket: z.string(), summary: z.string() }),
  start: (run) => research({ question: run.input.summary }),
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

describe("onEvent schedule", () => {
  test("compiles a schedule rule with r.schedule refs", () => {
    const automation = defineAutomation({
      key: "acme",
      scope: "project",
      rules: [
        onEvent({
          key: "poll-acme",
          event: "schedule",
          cron: "*/15 * * * *",
          timezone: "Europe/Stockholm",
          concurrency: { max: 1, waiting: 1 },
          to: (r) =>
            poll({
              since: r.schedule.previousScheduledFor,
              until: r.schedule.scheduledFor,
            }),
        }),
        onEvent({
          key: "nightly",
          event: "schedule",
          cron: "@daily",
          to: plan,
        }),
      ],
    });
    expect(automation.document.rules).toEqual([
      {
        key: "poll-acme",
        event: "schedule",
        cron: "*/15 * * * *",
        timezone: "Europe/Stockholm",
        concurrency: { max: 1, waiting: 1 },
        next: {
          routes: [
            {
              kind: "step",
              to: "poll-acme-api",
              args: {
                since: "event.schedule.previousScheduledFor",
                until: "event.schedule.scheduledFor",
              },
            },
          ],
        },
      },
      {
        key: "nightly",
        event: "schedule",
        cron: "@daily",
        next: { routes: [{ kind: "step", to: "plan" }] },
      },
    ]);
  });

  test("other events still compile on: workItem", () => {
    expect(wayfinder.document.rules[0]?.next.routes[0]).toEqual({
      kind: "step",
      to: "plan",
      on: "workItem",
    });
  });

  test("a schedule rule without cron is a build error", () => {
    expect(
      buildError(() =>
        untyped({
          key: "x",
          scope: "project",
          rules: [onEvent({ key: "s", event: "schedule", to: skip } as never)],
        }),
      ),
    ).toEqual(['/rules/0/cron: a "schedule" rule needs a cron expression']);
  });

  test("schedule in a work-item automation is a build error", () => {
    expect(
      buildError(() =>
        untyped({
          key: "x",
          scope: "workItem",
          rules: [
            onEvent({ key: "s", event: "schedule", cron: "@daily", to: skip }),
          ],
        }),
      ),
    ).toEqual([
      '/rules/0/event: "schedule" isn\'t an event of a work-item automation',
    ]);
  });

  test("compiles pipelines on a schedule rule, without on", () => {
    const automation = defineAutomation({
      key: "nightly",
      scope: "project",
      rules: [
        onEvent({
          key: "nightly",
          event: "schedule",
          cron: "0 2 * * *",
          to: (r) =>
            investigate({ ticket: "NIGHTLY", summary: r.schedule.key }),
        }),
        onEvent({ key: "bare", event: "schedule", cron: "@daily", to: triage }),
      ],
    });
    expect(automation.document.rules.map((rule) => rule.next)).toEqual([
      {
        routes: [
          {
            kind: "pipeline",
            to: "investigate",
            args: {
              ticket: { value: "NIGHTLY" },
              summary: "event.schedule.key",
            },
          },
        ],
      },
      { routes: [{ kind: "pipeline", to: "triage" }] },
    ]);
  });

  test("attach and .on(...) are build errors on a schedule rule", () => {
    const errors = buildError(() =>
      untyped({
        key: "x",
        scope: "project",
        rules: [
          onEvent({
            key: "s",
            event: "schedule",
            cron: "@daily",
            match: "all",
            routes: [
              { to: attach(wayfinder) as never },
              {
                to: ((r: { workItem: object }) =>
                  plan().on(r.workItem as never)) as never,
              },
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
      "/rules/0/next/routes/0: a schedule rule can't attach(...) an automation",
    );
    expect(errors[1]).toStartWith(
      "/rules/0/next/routes/1: .on(...) takes the work item",
    );
    expect(errors[2]).toStartWith(
      "/rules/0/next/routes/2: .on(...) takes the work item",
    );
  });
});
