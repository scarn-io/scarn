import { z } from "zod";
import type { AutomationDocument } from "@scarn/shared-core/automations";
import type { ArgValue, ConditionDocument } from "@scarn/shared-core/pipelines";
import { createStoredReader } from "@scarn/core/lib/db/stored-json";

/**
 * Read-side schemas for `automation_versions.document`, one per
 * `schema_version`. Structural only: unknown keys are stripped and publish
 * rules (rule key format and uniqueness, scope/event fit, cron and timezone
 * syntax, condition grammar) are not re-applied, so tightening the SDK's
 * `automationDocumentSchema` never makes a stored version unreadable. Each
 * version's shape is frozen here rather than imported from the SDK. A
 * breaking change to the stored shape adds a new version, a stored schema
 * for it, a `vN → vN+1` converter and a fixture under
 * `tests/pipeline-definitions/automation/fixtures/`. See
 * `docs/persistence/json-columns.md`.
 */

const storedObjectSchema = z.looseObject({});

const storedConditionSchema = z.custom<ConditionDocument>(
  (value) => storedObjectSchema.safeParse(value).success,
);
const storedArgValueSchema = z.custom<ArgValue>(
  (value) =>
    typeof value === "string" || storedObjectSchema.safeParse(value).success,
);

const storedSubjectSchema = z.enum(["workItem", "child"]);

const stepTargetShape = {
  kind: z.literal("step"),
  to: z.string(),
  args: z.record(z.string(), storedArgValueSchema).optional(),
  on: storedSubjectSchema.optional(),
};
const pipelineTargetShape = {
  kind: z.literal("pipeline"),
  to: z.string(),
  args: z.record(z.string(), storedArgValueSchema).optional(),
  on: storedSubjectSchema.optional(),
};
const attachTargetShape = { kind: z.literal("attach"), automation: z.string() };
const skipTargetShape = { kind: z.literal("skip") };

const when = { when: storedConditionSchema.optional() };

const storedTargetV1Schema = z.discriminatedUnion("kind", [
  z.object(stepTargetShape),
  z.object(pipelineTargetShape),
  z.object(attachTargetShape),
  z.object(skipTargetShape),
]);

const storedRouteV1Schema = z.discriminatedUnion("kind", [
  z.object({ ...when, ...stepTargetShape }),
  z.object({ ...when, ...pipelineTargetShape }),
  z.object({ ...when, ...attachTargetShape }),
  z.object({ ...when, ...skipTargetShape }),
]);

const storedNextV1Schema = z.object({
  match: z.enum(["first", "all"]).optional(),
  routes: z.array(storedRouteV1Schema),
  otherwise: storedTargetV1Schema.optional(),
});

const storedIntegrationTargetV1Schema = z.discriminatedUnion("kind", [
  z.object(stepTargetShape).omit({ on: true }),
  z.object(pipelineTargetShape).omit({ on: true }),
  z.object(skipTargetShape),
]);

const storedIntegrationNextV1Schema = z.object({
  match: z
    .enum(["first", "all"])
    .transform(() => "first" as const)
    .optional(),
  routes: z.array(
    z.discriminatedUnion("kind", [
      z.object({ ...when, ...stepTargetShape }).omit({ on: true }),
      z.object({ ...when, ...pipelineTargetShape }).omit({ on: true }),
      z.object({ ...when, ...skipTargetShape }),
    ]),
  ),
  otherwise: storedIntegrationTargetV1Schema.optional(),
});

/** A key resolved from an integration event: a ref, a literal or a concat of both. */
export const storedEventKeyV1Schema = z.union([
  z.string(),
  z.object({ value: z.string() }),
  z.object({
    concat: z.array(z.union([z.string(), z.object({ value: z.string() })])),
  }),
]);

const storedIntegrationRuleFields = {
  concurrency: z
    .object({
      max: z.number(),
      waiting: z.number(),
      key: storedEventKeyV1Schema.optional(),
    })
    .default({ max: 3, waiting: 20 }),
  concurrencyGroups: z.array(z.string()).optional(),
  conversation: z.object({ key: storedEventKeyV1Schema }).optional(),
  next: storedIntegrationNextV1Schema,
};

const REMOVED_SLACK_REF = /^event\.(mention|thread)(\.|$)/;

/** Refs anywhere in a rule; literals (`value`) aren't refs, so they're skipped. */
// eslint-disable-next-line local/no-unknown-parameter-type -- walks a stored, structurally untyped rule
const removedSlackRefs = (value: unknown): string[] => {
  if (typeof value === "string") {
    return REMOVED_SLACK_REF.test(value) ? [value] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap(removedSlackRefs);
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, entry]) =>
      key === "value" ? [] : removedSlackRefs(entry),
    );
  }
  return [];
};

/** Rules published before rule keys were required have none; see {@link defaultRuleKey}. */
const storedRuleKeySchema = z.string().optional();

const storedRuleV1Schema = z.discriminatedUnion("event", [
  z.object({
    key: storedRuleKeySchema,
    event: z.enum([
      "self.attached",
      "child.created",
      "child.ready",
      "child.closed",
      "workItem.created",
      "workItem.ready",
      "workItem.label.added",
    ]),
    next: storedNextV1Schema,
  }),
  z.object({
    key: storedRuleKeySchema,
    event: z.literal("schedule"),
    cron: z.string(),
    timezone: z.string().optional(),
    concurrency: z.object({ max: z.number(), waiting: z.number() }).optional(),
    concurrencyGroups: z.array(z.string()).optional(),
    next: storedNextV1Schema,
  }),
  z
    .object({
      key: storedRuleKeySchema,
      event: z
        .enum(["slack.mention", "integrations.slack.mention"])
        .transform(() => "integrations.slack.mention" as const),
      ...storedIntegrationRuleFields,
    })
    .superRefine((rule, ctx) => {
      const removed = removedSlackRefs(rule);
      if (removed.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: `slack.mention rule reads removed refs (${removed.join(", ")}); "event.mention" and "event.thread" were replaced by "event.slack" and "event.payload", so republish the automation`,
        });
      }
    }),
  z.object({
    key: storedRuleKeySchema,
    event: z.enum([
      "integrations.github.issues",
      "integrations.github.issue_comment",
      "integrations.github.pull_request",
      "integrations.github.workflow_run",
      "integrations.github.check_suite",
      "integrations.github.check_run",
    ]),
    ...storedIntegrationRuleFields,
  }),
]);

/**
 * The key given to a stored rule that has none: `rule-<n>`, 1-based. The
 * `backfill_automation_rule_keys` migration writes the same keys.
 */
export const defaultRuleKey = (index: number): string =>
  `rule-${String(index + 1)}`;

export const storedAutomationDocumentV1Schema = z
  .object({
    $schema: z.string().optional(),
    kind: z.literal("automation"),
    schemaVersion: z.literal(1),
    key: z.string(),
    title: z.string().optional(),
    scope: z.enum(["workItem", "project"]),
    rules: z.array(storedRuleV1Schema),
  })
  .transform((document): AutomationDocument => ({
    ...document,
    rules: document.rules.map((rule, index) => ({
      ...rule,
      key: rule.key ?? defaultRuleKey(index),
    })),
  }));

export const CURRENT_AUTOMATION_DOCUMENT_SCHEMA_VERSION = 1;

/** The JSON column of an `automation_versions` row, as read. */
export type StoredAutomationVersionColumns = { document: unknown };

/**
 * Reads a version's `document` at `schemaVersion` into the current shape,
 * or explains why it is unreadable.
 */
export const readStoredAutomationDocument = createStoredReader<
  StoredAutomationVersionColumns,
  AutomationDocument,
  1
>({
  current: CURRENT_AUTOMATION_DOCUMENT_SCHEMA_VERSION,
  byVersion: {
    1: (columns) =>
      storedAutomationDocumentV1Schema.safeParse(columns.document),
  },
});
