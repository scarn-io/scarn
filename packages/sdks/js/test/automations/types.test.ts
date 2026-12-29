/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-assignment -- lines under @ts-expect-error are invalid on purpose */
/**
 * Type tests for automations: the scope limits the events a rule may name,
 * `r.child` exists only on `child.*` events, `r.label` only on
 * `workItem.label.added`, and `attach` only fits project automations. The
 * `@ts-expect-error` cases sit in `typeOnly`, so they're checked but not run.
 * Checks with no runtime half live in `types.type-test.ts`.
 */
import { describe, expect, expectTypeOf, test } from "bun:test";
import { z } from "zod";
import {
  contains,
  definePipeline,
  equal,
  succeed,
  type Placeholder,
} from "@scarn/sdk/pipelines";
import {
  attach,
  concat,
  defineAutomation,
  onEvent,
  skip,
} from "@scarn/sdk/automations";
import { plan, research, triage, wayfinder } from "./fixtures/wayfinder";

const investigate = definePipeline({
  key: "investigate",
  input: z.object({ ticket: z.string(), summary: z.string() }),
  start: (run) => research({ question: run.input.summary }),
  flow: [research.next(succeed("done"))],
});

function typeOnly(run: () => void): void {
  void run;
}

describe("automation types", () => {
  test("r.child exists only on child.* events", () => {
    const rule = onEvent({
      key: "child-created",
      event: "child.created",
      to: (r) => {
        expectTypeOf(r.child.title).toEqualTypeOf<Placeholder<string>>();
        expectTypeOf(r.child.labels).toEqualTypeOf<Placeholder<string[]>>();
        expectTypeOf(r.workItem.state).toEqualTypeOf<
          Placeholder<"open" | "closed">
        >();
        expectTypeOf(r.workItem.platformKey).toEqualTypeOf<
          Placeholder<string>
        >();
        expectTypeOf(r.child.id).toEqualTypeOf<Placeholder<string>>();
        return plan().on(r.child);
      },
    });
    expect(
      defineAutomation({ key: "ok", scope: "workItem", rules: [rule] }).document
        .rules[0]?.next.routes[0],
    ).toEqual({ kind: "step", to: "plan", on: "child" });
    typeOnly(() => {
      onEvent({
        key: "self-attached",
        event: "self.attached",
        // @ts-expect-error no child on self.attached
        to: (r) => plan().on(r.child),
      });
      onEvent({
        key: "work-item-ready",
        event: "workItem.ready",
        // @ts-expect-error no child on project events
        routes: [{ when: (r) => contains(r.child.labels, "x"), to: plan }],
      });
    });
  });

  test("r.label exists only on workItem.label.added", () => {
    expect(() =>
      onEvent({
        key: "work-item-label-added",
        event: "workItem.label.added",
        routes: [{ when: (r) => equal(r.label, "bug"), to: triage }],
      }),
    ).not.toThrow();
    typeOnly(() => {
      onEvent({
        key: "work-item-created",
        event: "workItem.created",
        // @ts-expect-error no label on workItem.created
        routes: [{ when: (r) => equal(r.label, "bug"), to: triage }],
      });
    });
  });

  test("attach fits project automations only", () => {
    expect(() =>
      defineAutomation({
        key: "p",
        scope: "project",
        rules: [
          onEvent({
            key: "work-item-created",
            event: "workItem.created",
            to: attach(wayfinder),
          }),
        ],
      }),
    ).not.toThrow();
    typeOnly(() => {
      onEvent({
        key: "child-ready",
        event: "child.ready",
        // @ts-expect-error attach in a work-item event's rule
        to: attach(wayfinder),
      });
      onEvent({
        key: "child-ready",
        event: "child.ready",
        routes: [{ to: skip }],
        // @ts-expect-error attach as otherwise of a work-item rule
        otherwise: () => attach(wayfinder),
      });
      const project = defineAutomation({
        key: "p2",
        scope: "project",
        rules: [],
      });
      // @ts-expect-error only a work-item automation can be attached
      attach(project);
    });
  });

  test("targets: step calls, bare steps, pipelines, skip", () => {
    expect(() =>
      onEvent({
        key: "child-ready",
        event: "child.ready",
        match: "all",
        routes: [
          { to: plan },
          { to: triage },
          { to: (r) => triage.on(r.child) },
          { to: (r) => research({ question: r.child.title }) },
          { to: skip },
        ],
      }),
    ).not.toThrow();
    typeOnly(() => {
      // @ts-expect-error research has a required input, so it isn't a bare target
      onEvent({ key: "child-ready", event: "child.ready", to: research });
      onEvent({
        key: "child-ready",
        event: "child.ready",
        // @ts-expect-error a step's args are type-checked
        to: (r) => research({ question: r.child.labels }),
      });
      onEvent({
        key: "child-ready",
        event: "child.ready",
        // @ts-expect-error a condition isn't a target
        to: (r) => contains(r.child.labels, "x"),
      });
      // @ts-expect-error otherwise only goes with routes
      onEvent({
        key: "child-ready",
        event: "child.ready",
        to: plan,
        otherwise: skip,
      });
    });
  });

  test("pipeline targets: called with typed args, bare only without required input", () => {
    expect(() =>
      onEvent({
        key: "ready",
        event: "workItem.ready",
        match: "all",
        routes: [
          {
            to: (r) =>
              investigate({
                ticket: r.workItem.platformKey,
                summary: r.workItem.title,
              }).on(r.workItem),
          },
          { to: (r) => triage().on(r.workItem) },
          { to: triage },
        ],
      }),
    ).not.toThrow();
    expect(() =>
      onEvent({
        key: "nightly",
        event: "schedule",
        cron: "0 2 * * *",
        match: "all",
        routes: [
          {
            to: (r) =>
              investigate({ ticket: "NIGHTLY", summary: r.schedule.key }),
          },
          { to: triage },
        ],
      }),
    ).not.toThrow();
    typeOnly(() => {
      // @ts-expect-error investigate has a required input, so it isn't a bare target
      onEvent({ key: "ready", event: "workItem.ready", to: investigate });
      onEvent({
        key: "ready",
        event: "workItem.ready",
        to: (r) =>
          // @ts-expect-error a pipeline's args are type-checked against its input
          investigate({ ticket: r.workItem.labels, summary: "x" }).on(
            r.workItem,
          ),
      });
      // @ts-expect-error summary is required
      investigate({ ticket: "x" });
      onEvent({
        key: "nightly",
        event: "schedule",
        cron: "@daily",
        // @ts-expect-error a schedule rule's pipeline runs for no work item
        to: (r) => investigate({ ticket: "x", summary: "y" }).on(r.workItem),
      });
    });
  });

  test("integrations.slack.mention: r.event.slack and r.event.payload refs, step, pipeline or skip targets", () => {
    const rule = onEvent({
      key: "answer-mentions",
      event: "integrations.slack.mention",
      routes: [
        {
          when: (r) => {
            expectTypeOf(r.event.slack.text).toEqualTypeOf<
              Placeholder<string>
            >();
            expectTypeOf(r.event.slack.teamId).toEqualTypeOf<
              Placeholder<string>
            >();
            expectTypeOf(r.event.slack.eventId).toEqualTypeOf<
              Placeholder<string>
            >();
            expectTypeOf(r.event.slack.userId).toEqualTypeOf<
              Placeholder<string>
            >();
            expectTypeOf(r.event.slack.ts).toEqualTypeOf<Placeholder<string>>();
            expectTypeOf(r.event.slack.channelId).toEqualTypeOf<
              Placeholder<string>
            >();
            expectTypeOf(r.event.slack.threadTs).toEqualTypeOf<
              Placeholder<string>
            >();
            return equal(r.event.slack.channelId, "C1");
          },
          to: (r) =>
            investigate({
              ticket: r.event.slack.threadTs,
              summary: r.event.slack.text,
            }),
        },
      ],
      otherwise: triage,
    });
    expect(
      defineAutomation({ key: "slack", scope: "project", rules: [rule] })
        .document.rules[0]?.next.routes[0],
    ).toMatchObject({
      kind: "pipeline",
      to: "investigate",
      args: { ticket: "event.slack.threadTs", summary: "event.slack.text" },
    });
    typeOnly(() => {
      defineAutomation({
        key: "w",
        scope: "workItem",
        rules: [
          // @ts-expect-error a Slack mention is a project event
          onEvent({ key: "m", event: "integrations.slack.mention", to: skip }),
        ],
      });
      onEvent({ key: "m", event: "integrations.slack.mention", to: plan });
      onEvent({
        key: "m",
        event: "integrations.slack.mention",
        to: (r) => research({ question: r.event.slack.text }),
      });
      onEvent({
        key: "m",
        event: "integrations.slack.mention",
        conversation: (r) =>
          concat("slack:", r.event.slack.channelId, ":", r.event.slack.threadTs),
        concurrency: {
          max: 1,
          waiting: 10,
          key: (r) => concat("slack:", r.event.slack.threadTs),
        },
        to: skip,
      });
      // @ts-expect-error a Slack mention rule has no r.mention
      onEvent({ key: "m", event: "integrations.slack.mention", to: (r) => research({ question: r.mention.text }) });
      // @ts-expect-error a Slack mention rule can't attach
      onEvent({ key: "m", event: "integrations.slack.mention", to: attach(wayfinder) });
      onEvent({
        key: "m",
        event: "integrations.slack.mention",
        // @ts-expect-error a Slack mention rule is about no work item
        to: (r) => investigate({ ticket: "x", summary: "y" }).on(r.workItem),
      });
      onEvent({
        key: "m",
        event: "integrations.slack.mention",
        // @ts-expect-error a Slack mention rule has no schedule
        routes: [{ when: (r) => equal(r.schedule.key, "x"), to: triage }],
      });
      // @ts-expect-error only a schedule rule takes cron
      onEvent({ key: "m", event: "integrations.slack.mention", cron: "@daily", to: skip });
      onEvent({
        key: "nightly",
        event: "schedule",
        cron: "@daily",
        // @ts-expect-error a schedule rule has no Slack envelope
        to: (r) => investigate({ ticket: "x", summary: r.event.slack.text }),
      });
    });
  });
});
