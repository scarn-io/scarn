/**
 * The zod schema for automation JSON documents (schema version 1): what
 * `defineAutomation` compiles to and `scarn pipelines build` writes as
 * `<key>.json`, next to the pipeline documents.
 *
 * ```json
 * {
 *   "kind": "automation",
 *   "schemaVersion": 1,
 *   "key": "wayfinder",
 *   "title": "Wayfinder",
 *   "scope": "workItem",
 *   "rules": [
 *     {
 *       "key": "research",
 *       "event": "child.ready",
 *       "next": {
 *         "routes": [
 *           {
 *             "when": { "path": "event.child.labels", "op": "contains", "value": "wayfinder:research" },
 *             "kind": "step",
 *             "to": "research",
 *             "args": { "question": "event.child.title" },
 *             "on": "child"
 *           }
 *         ],
 *         "otherwise": { "kind": "skip" }
 *       }
 *     }
 *   ]
 * }
 * ```
 *
 * - Every rule has a `key` (letters, digits, `_` and `-`), unique within the
 *   automation.
 * - `scope` limits `event`: work-item automations react to `self.attached`
 *   and `child.*`, project automations to `workItem.*`, `schedule` and
 *   integration events.
 * - A `schedule` rule also has `cron` (5 fields or an `@` alias, see
 *   `cron.ts`), an optional IANA `timezone` (default `UTC`) and an optional
 *   `concurrency` (`{ max, waiting }`, default `{ max: 1, waiting: 0 }`), its
 *   own group, and optional `concurrencyGroups`, keys of named
 *   `per: "project"` groups its runs also join (at most one).
 * - `next` has the shape of a pipeline node's `next`: `match` (`"first"`, the
 *   default, or `"all"`), `routes`, each with an optional `when`, and
 *   `otherwise`. A rule with one target compiles to one route without `when`.
 * - Each route is a target: `step` (a step key, with args) or `pipeline` (a
 *   pipeline key, with args bound to its input), each started for the work
 *   item `on` names (`"workItem"`, the one the rule is about, or `"child"`,
 *   only on `child.*` events); `attach` (another automation's key, project
 *   scope only); or `skip`. `schedule` rules are about no work item: they
 *   start steps and pipelines without `on`, or skip, and never attach.
 *   Integration rules (GitHub and `slack.mention`) start steps or pipelines
 *   without `on`, or skip,
 *   with default concurrency `{ max: 3, waiting: 20 }`, whose optional `key`
 *   (same forms as `conversation.key`) limits runs per resolved key instead
 *   of per rule. They may name project `concurrencyGroups` and a
 *   `conversation: { key: <ref, literal or concat> }`.
 * - Refs in `when` and `args` read the event: `event.workItem.<prop>`,
 *   `event.child.<prop>` (on `child.*` events) and `event.label` (on
 *   `workItem.label.added`), where `<prop>` is `title`, `description`,
 *   `labels`, `state` or `fields.<name>`; on `schedule`, only
 *   `event.schedule.key`, `.scheduledFor`, `.previousScheduledFor` and
 *   `.timezone`; on `slack.mention`,
 *   `event.slack.<teamId|eventId|channelId|userId|ts|threadTs|text>` and
 *   `event.payload.*`. Args use the pipeline arg format (a ref string,
 *   `{ "value": ... }` or `{ "list": [...] }`).
 *
 * The schema checks structure and that events fit the scope. Whether `to`
 * names a known step or pipeline, and whether args fit its input, is checked
 * when the automation is published.
 */
import { z } from "zod";
import {
  argValueSchema,
  conditionSchema,
  MATCH_MODES,
  NODE_ID_PATTERN,
} from "../pipeline-document/schema";
import {
  cronExpressionError,
  DEFAULT_SCHEDULE_TIMEZONE,
  timezoneError,
} from "./cron";

export const AUTOMATION_SCOPES = ["workItem", "project"] as const;

/** Events of a work-item automation: about its own work item and its child work items. */
export const WORK_ITEM_AUTOMATION_EVENTS = [
  "self.attached",
  "child.created",
  "child.ready",
  "child.closed",
] as const;

/** GitHub webhook events supported by project automations. */
export const GITHUB_AUTOMATION_EVENTS = [
  "integrations.github.issues",
  "integrations.github.issue_comment",
  "integrations.github.pull_request",
  "integrations.github.workflow_run",
  "integrations.github.check_suite",
] as const;

/**
 * Events of a project automation: about any top-level work item in the
 * project, schedules and integration events, which are about no work item.
 */
export const PROJECT_AUTOMATION_EVENTS = [
  "workItem.created",
  "workItem.ready",
  "workItem.label.added",
  "schedule",
  "slack.mention",
  "integrations.slack.mention",
  ...GITHUB_AUTOMATION_EVENTS,
] as const;

export const AUTOMATION_EVENTS = [
  ...WORK_ITEM_AUTOMATION_EVENTS,
  ...PROJECT_AUTOMATION_EVENTS,
] as const;

/** Events about a work item, excluding schedules and integration events. */
export const WORK_ITEM_EVENTS = [
  ...WORK_ITEM_AUTOMATION_EVENTS,
  "workItem.created",
  "workItem.ready",
  "workItem.label.added",
] as const satisfies readonly AutomationEvent[];

/** Which work item a started Task or pipeline run is for. */
export const AUTOMATION_SUBJECTS = ["workItem", "child"] as const;

export type AutomationScope = (typeof AUTOMATION_SCOPES)[number];
export type WorkItemAutomationEvent =
  (typeof WORK_ITEM_AUTOMATION_EVENTS)[number];
export type ProjectAutomationEvent = (typeof PROJECT_AUTOMATION_EVENTS)[number];
export type GitHubAutomationEvent = (typeof GITHUB_AUTOMATION_EVENTS)[number];
export type AutomationEvent = (typeof AUTOMATION_EVENTS)[number];
export type WorkItemEvent = (typeof WORK_ITEM_EVENTS)[number];
export type AutomationSubject = (typeof AUTOMATION_SUBJECTS)[number];

/** The scope whose automations react to `event`. */
export function scopeOfEvent(event: AutomationEvent): AutomationScope {
  return (WORK_ITEM_AUTOMATION_EVENTS as readonly string[]).includes(event)
    ? "workItem"
    : "project";
}

/** Whether `event` has a `child` work item. */
export function eventHasChild(event: AutomationEvent): boolean {
  return event.startsWith("child.");
}

/**
 * Whether `event` comes from an integration (GitHub, Slack mentions): its
 * rules take `concurrency`, `conversation` and first-match routes.
 */
export function isIntegrationEvent(event: string): boolean {
  return event === "slack.mention" || event.startsWith("integrations.");
}

/** Whether `event` is about a work item, so its targets start for one (`on`). */
export function eventHasWorkItem(event: AutomationEvent): boolean {
  return (
    event !== "schedule" &&
    event !== "slack.mention" &&
    !event.startsWith("integrations.")
  );
}

const keySchema = z.string().min(1);
const subjectSchema = z.enum(AUTOMATION_SUBJECTS);

const stepTargetShape = {
  kind: z.literal("step"),
  to: keySchema,
  args: z.record(z.string().min(1), argValueSchema).optional(),
  /** Required on events about a work item; left out on events about none. */
  on: subjectSchema.optional(),
};

const pipelineTargetShape = {
  kind: z.literal("pipeline"),
  to: keySchema,
  /** The run's input, bound from event refs and literals; omitted means `{}`. */
  args: z.record(z.string().min(1), argValueSchema).optional(),
  /** Required on events about a work item; left out on events about none. */
  on: subjectSchema.optional(),
};

const attachTargetShape = {
  kind: z.literal("attach"),
  automation: keySchema,
};

const skipTargetShape = { kind: z.literal("skip") };

/** What a rule starts: a step's Task, a pipeline run, an attachment, or nothing. */
export const automationTargetSchema = z.discriminatedUnion("kind", [
  z.strictObject(stepTargetShape),
  z.strictObject(pipelineTargetShape),
  z.strictObject(attachTargetShape),
  z.strictObject(skipTargetShape),
]);

const when = { when: conditionSchema.optional() };

/** One route: an optional `when`, then the target's keys. */
export const automationRouteSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...when, ...stepTargetShape }),
  z.strictObject({ ...when, ...pipelineTargetShape }),
  z.strictObject({ ...when, ...attachTargetShape }),
  z.strictObject({ ...when, ...skipTargetShape }),
]);

export const automationNextSchema = z.strictObject({
  match: z.enum(MATCH_MODES).optional(),
  routes: z.array(automationRouteSchema).min(1),
  otherwise: automationTargetSchema.optional(),
});

export const RULE_KEY_PATTERN = NODE_ID_PATTERN;

const ruleKeySchema = z
  .string()
  .regex(
    RULE_KEY_PATTERN,
    "Rule keys may only contain letters, digits, '_' and '-'",
  );

/**
 * How many runs of one schedule may be open at once: `max` running and up
 * to `waiting` more waiting for a slot. A tick that finds the group full is
 * skipped.
 */
export const scheduleConcurrencySchema = z.strictObject({
  max: z.number().int().min(1),
  waiting: z.number().int().min(0),
});

export type ScheduleConcurrency = z.infer<typeof scheduleConcurrencySchema>;

/** Skip a tick while a run of the schedule is still open. */
export const DEFAULT_SCHEDULE_CONCURRENCY: ScheduleConcurrency = {
  max: 1,
  waiting: 0,
};

/** Integration deliveries allow a small bounded backlog by default. */
export const DEFAULT_INTEGRATION_CONCURRENCY: ScheduleConcurrency = {
  max: 3,
  waiting: 20,
};

const cronSchema = z.string().superRefine((cron, ctx) => {
  const error = cronExpressionError(cron);
  if (error !== null) {
    ctx.addIssue({ code: "custom", message: error });
  }
});

const timezoneSchema = z.string().superRefine((timezone, ctx) => {
  const error = timezoneError(timezone);
  if (error !== null) {
    ctx.addIssue({ code: "custom", message: error });
  }
});

const eventRuleSchema = z.strictObject({
  key: ruleKeySchema,
  event: z.enum(WORK_ITEM_EVENTS),
  next: automationNextSchema,
});

/** A `schedule` rule: starts its step whenever `cron` matches in `timezone`. */
export const scheduleRuleSchema = z.strictObject({
  key: ruleKeySchema,
  event: z.literal("schedule"),
  cron: cronSchema,
  /** IANA timezone `cron` is read in; defaults to UTC. */
  timezone: timezoneSchema.optional(),
  /** Defaults to {@link DEFAULT_SCHEDULE_CONCURRENCY}. */
  concurrency: scheduleConcurrencySchema.optional(),
  /**
   * Keys of named concurrency groups (`per: "project"`) every run also
   * joins. Publishing allows at most {@link MAX_RULE_CONCURRENCY_GROUPS}
   * and checks each exists.
   */
  concurrencyGroups: z.array(z.string().min(1)).optional(),
  next: automationNextSchema,
});

/** The most named concurrency groups one schedule or integration rule may join. */
export const MAX_RULE_CONCURRENCY_GROUPS = 1;

/** Backward-compatible alias for {@link MAX_RULE_CONCURRENCY_GROUPS}. */
export const MAX_SCHEDULE_CONCURRENCY_GROUPS = MAX_RULE_CONCURRENCY_GROUPS;

const integrationNextSchema = automationNextSchema.extend({
  match: z.literal("first").optional(),
  routes: z
    .array(
      z.discriminatedUnion("kind", [
        z.strictObject({ ...when, ...stepTargetShape }).omit({ on: true }),
        z.strictObject({ ...when, ...pipelineTargetShape }).omit({ on: true }),
        z.strictObject({ ...when, ...skipTargetShape }),
      ]),
    )
    .min(1),
  otherwise: z
    .discriminatedUnion("kind", [
      z.strictObject(stepTargetShape).omit({ on: true }),
      z.strictObject(pipelineTargetShape).omit({ on: true }),
      z.strictObject(skipTargetShape),
    ])
    .optional(),
});

/**
 * A key resolved from an integration event: a ref string, a literal
 * `{ value }`, or `{ concat: [...] }` of refs and literals.
 */
export const eventKeyExpressionSchema = z.union([
  z.string().min(1),
  z.strictObject({ value: z.string() }),
  z.strictObject({
    concat: z.array(
      z.union([z.string().min(1), z.strictObject({ value: z.string() })]),
    ),
  }),
]);

export type EventKeyExpression = z.infer<typeof eventKeyExpressionSchema>;

/**
 * An integration rule's inline limit. With `key`, admission counts only the
 * rule's open runs whose key resolved to the same value.
 */
export const integrationConcurrencySchema = scheduleConcurrencySchema.extend({
  key: eventKeyExpressionSchema.optional(),
});

export type IntegrationConcurrency = z.infer<
  typeof integrationConcurrencySchema
>;

/** A GitHub delivery starts a step or pipeline without a work item. */
export const integrationEventRuleSchema = z.strictObject({
  key: ruleKeySchema,
  event: z.enum(GITHUB_AUTOMATION_EVENTS),
  concurrency: integrationConcurrencySchema.default(
    DEFAULT_INTEGRATION_CONCURRENCY,
  ),
  concurrencyGroups: z.array(z.string().min(1)).optional(),
  conversation: z.strictObject({ key: eventKeyExpressionSchema }).optional(),
  next: integrationNextSchema,
});

export type IntegrationEventRule = z.infer<typeof integrationEventRuleSchema>;

/**
 * A Slack mention rule starts a step or pipeline whenever someone mentions
 * the bot, like a GitHub rule. Legacy input names normalize to the
 * integration name.
 */
export const slackMentionRuleSchema = z.strictObject({
  key: ruleKeySchema,
  event: z
    .enum(["slack.mention", "integrations.slack.mention"])
    .transform(() => "integrations.slack.mention" as const),
  concurrency: integrationConcurrencySchema.default(
    DEFAULT_INTEGRATION_CONCURRENCY,
  ),
  concurrencyGroups: z.array(z.string().min(1)).optional(),
  conversation: z.strictObject({ key: eventKeyExpressionSchema }).optional(),
  next: integrationNextSchema,
});

export type SlackMentionRule = z.infer<typeof slackMentionRuleSchema>;

export const automationRuleSchema = z.discriminatedUnion("event", [
  eventRuleSchema,
  scheduleRuleSchema,
  slackMentionRuleSchema,
  integrationEventRuleSchema,
]);

export type ScheduleRule = z.infer<typeof scheduleRuleSchema>;

/** A schedule rule's settings with defaults filled in. */
export interface ScheduleSettings {
  key: string;
  cron: string;
  timezone: string;
  concurrency: ScheduleConcurrency;
  concurrencyGroups: string[];
}

export function scheduleSettingsOf(rule: ScheduleRule): ScheduleSettings {
  return {
    key: rule.key,
    cron: rule.cron,
    timezone: rule.timezone ?? DEFAULT_SCHEDULE_TIMEZONE,
    concurrency: rule.concurrency ?? DEFAULT_SCHEDULE_CONCURRENCY,
    concurrencyGroups: [...(rule.concurrencyGroups ?? [])],
  };
}

/** The settings of every `schedule` rule in `document`, in rule order. */
export function schedulesOf(document: AutomationDocument): ScheduleSettings[] {
  return document.rules
    .filter((rule): rule is ScheduleRule => rule.event === "schedule")
    .map(scheduleSettingsOf);
}

type Target = z.infer<typeof automationTargetSchema>;

function targetsOf(
  rule: z.infer<typeof automationRuleSchema>,
): { target: Target; path: (string | number)[] }[] {
  return [
    ...rule.next.routes.map((target, index) => ({
      target,
      path: ["routes", index],
    })),
    ...(rule.next.otherwise === undefined
      ? []
      : [{ target: rule.next.otherwise, path: ["otherwise"] }]),
  ];
}

export const automationDocumentSchema = z
  .strictObject({
    $schema: z.string().optional(),
    kind: z.literal("automation"),
    schemaVersion: z.literal(1),
    key: keySchema,
    title: z.string().optional(),
    scope: z.enum(AUTOMATION_SCOPES),
    rules: z.array(automationRuleSchema),
  })
  .superRefine((document, ctx) => {
    const seenKeys = new Set<string>();
    document.rules.forEach((rule, index) => {
      if (seenKeys.has(rule.key)) {
        ctx.addIssue({
          code: "custom",
          message: `Another rule already has the key "${rule.key}"; rule keys must be unique within an automation`,
          path: ["rules", index, "key"],
        });
      }
      seenKeys.add(rule.key);
      if (scopeOfEvent(rule.event) !== document.scope) {
        ctx.addIssue({
          code: "custom",
          message: `"${rule.event}" isn't an event of a ${document.scope === "workItem" ? "work-item" : "project"} automation`,
          path: ["rules", index, "event"],
        });
      }
      for (const { target, path } of targetsOf(rule)) {
        const at = ["rules", index, "next", ...path];
        if (!eventHasWorkItem(rule.event)) {
          if (target.kind === "attach") {
            ctx.addIssue({
              code: "custom",
              message: `A ${rule.event} rule can't "attach": attaching needs a work item, so start a step or pipeline that creates one instead`,
              path: [...at, "kind"],
            });
          }
          if (
            (target.kind === "step" || target.kind === "pipeline") &&
            target.on !== undefined
          ) {
            ctx.addIssue({
              code: "custom",
              message: `A ${rule.event} rule's ${target.kind} runs for no work item, so it has no "on"`,
              path: [...at, "on"],
            });
          }
          continue;
        }
        if (target.kind === "attach" && document.scope !== "project") {
          ctx.addIssue({
            code: "custom",
            message: "Only a project automation can attach automations",
            path: ["rules", index, "next"],
          });
        }
        if (
          (target.kind === "step" || target.kind === "pipeline") &&
          target.on === undefined
        ) {
          ctx.addIssue({
            code: "custom",
            message: `A ${target.kind} target needs "on": "workItem"${eventHasChild(rule.event) ? ' or "child"' : ""}`,
            path: [...at, "on"],
          });
        }
        if (
          (target.kind === "step" || target.kind === "pipeline") &&
          target.on === "child" &&
          !eventHasChild(rule.event)
        ) {
          ctx.addIssue({
            code: "custom",
            message: `"${rule.event}" has no child work item, so a target can't be "on": "child"`,
            path: ["rules", index, "next"],
          });
        }
      }
    });
  });

export type AutomationTargetJson = Target;
export type AutomationRoute = z.infer<typeof automationRouteSchema>;
export type AutomationNext = z.infer<typeof automationNextSchema>;
export type AutomationRule = z.infer<typeof automationRuleSchema>;
export type AutomationDocument = z.infer<typeof automationDocumentSchema>;

/** The JSON Schema for automation documents, for editors and external tools. */
export function automationDocumentJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(automationDocumentSchema, { io: "input" });
}
