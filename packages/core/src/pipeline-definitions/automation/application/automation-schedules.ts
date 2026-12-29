/**
 * Keeps `automation_schedules` in step with a project automation's latest
 * version, and the per-project limit on schedules that can fire.
 *
 * Publishing syncs schedules by rule key: a new key gets a schedule due at
 * the next cron time; the same key with the same cron and timezone keeps its
 * next run and takes the new concurrency; a changed cron or timezone
 * recomputes the next run from now; a key no longer in the document is
 * removed, and publishing it again starts a new schedule.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { createUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AutomationEventRuleRepo } from "./automation-event-rule-repo";
import { CoreValidationError } from "@scarn/core/lib/errors";
import {
  schedulesOf,
  type AutomationDocument,
  type IntegrationEventRule,
  type SlackMentionRule,
} from "@scarn/shared-core/automations";
import type { AutomationEntity } from "../domain/automation-entity";
import { AutomationScheduleEntity } from "../domain/automation-schedule-entity";
import type { AutomationScheduleRepo } from "./automation-schedule-repo";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import {
  checkScheduleConcurrencyGroups,
  deleteScheduleConcurrencyGroup,
  deleteEventRuleConcurrencyGroup,
  upsertEventRuleConcurrencyGroup,
  upsertScheduleConcurrencyGroup,
} from "@scarn/core/pipeline-definitions/concurrency-group/application/sync-declared-concurrency-groups";

/** The most live schedules a project's enabled automations may have together. */
export const MAX_ENABLED_SCHEDULES_PER_PROJECT = 20;

/**
 * Fails when `automation`, enabled with `scheduleCount` schedules, would
 * take the project's enabled schedules over the limit.
 */
export const checkScheduleLimit = async (
  automation: AutomationEntity,
  scheduleCount: number,
  automationScheduleRepo: AutomationScheduleRepo,
  tx: DbExecutor,
): Promise<CoreValidationError | null> => {
  if (scheduleCount === 0) {
    return null;
  }
  const others = await automationScheduleRepo.countLiveEnabledInProject(
    automation.projectId,
    automation.id,
    tx,
  );
  if (others + scheduleCount <= MAX_ENABLED_SCHEDULES_PER_PROJECT) {
    return null;
  }
  return new CoreValidationError(
    `A project's enabled automations can have at most ${String(MAX_ENABLED_SCHEDULES_PER_PROJECT)} schedules; other enabled automations have ${String(others)} and '${automation.key}' has ${String(scheduleCount)}`,
    "AUTOMATION_SCHEDULE_LIMIT_EXCEEDED",
    {
      limit: MAX_ENABLED_SCHEDULES_PER_PROJECT,
      otherSchedules: others,
      automationSchedules: scheduleCount,
    },
  );
};

/** The independently concurrent integration rules: GitHub deliveries and Slack mentions. */
export const eventRulesOf = (
  document: AutomationDocument,
): (IntegrationEventRule | SlackMentionRule)[] =>
  document.rules.filter(
    (rule): rule is IntegrationEventRule | SlackMentionRule =>
      rule.event.startsWith("integrations."),
  );

/**
 * Checks the named concurrency groups `document`'s schedule and integration
 * rules join (`checkScheduleConcurrencyGroups`).
 */
export const checkRuleConcurrencyGroups = async (
  projectId: AutomationEntity["projectId"],
  document: AutomationDocument,
  concurrencyGroupRepo: Pick<ConcurrencyGroupRepo, "findNamedForShare">,
  tx: DbExecutor,
): Promise<CoreValidationError | null> =>
  (await checkScheduleConcurrencyGroups(
    projectId,
    schedulesOf(document),
    concurrencyGroupRepo,
    tx,
  )) ??
  (await checkScheduleConcurrencyGroups(
    projectId,
    eventRulesOf(document).map((rule) => ({
      key: rule.key,
      concurrencyGroups: rule.concurrencyGroups ?? [],
    })),
    concurrencyGroupRepo,
    tx,
    "Event",
  ));

/** Mirrors integration rules by live rule key, preserving removed rows for their owners. */
export const syncAutomationEventRules = async (
  automation: AutomationEntity,
  document: AutomationDocument,
  now: Date,
  deps: {
    automationEventRuleRepo: AutomationEventRuleRepo;
    concurrencyGroupRepo: ConcurrencyGroupRepo;
  },
  tx: DbExecutor,
): Promise<void> => {
  const live = new Map(
    (
      await deps.automationEventRuleRepo.listLiveByAutomationId(
        automation.id,
        tx,
      )
    ).map((rule) => [rule.key, rule]),
  );
  const published = eventRulesOf(document);
  const keys = new Set(published.map((rule) => rule.key));
  for (const rule of live.values()) {
    if (!keys.has(rule.key)) {
      await deps.automationEventRuleRepo.update(
        { ...rule, removedAt: now },
        tx,
      );
      await deleteEventRuleConcurrencyGroup(
        { projectId: automation.projectId, eventRuleId: rule.id },
        now,
        deps.concurrencyGroupRepo,
        tx,
      );
    }
  }
  for (const settings of published) {
    const existing = live.get(settings.key);
    const rule = {
      id: existing?.id ?? createUuidV7(),
      automationId: automation.id,
      key: settings.key,
      event: settings.event,
      concurrency: {
        max: settings.concurrency.max,
        waiting: settings.concurrency.waiting,
      },
      concurrencyKey: settings.concurrency.key ?? null,
      concurrencyGroupKeys: [...(settings.concurrencyGroups ?? [])],
      removedAt: null,
      createdAt: existing?.createdAt ?? now,
    };
    await (existing
      ? deps.automationEventRuleRepo.update(rule, tx)
      : deps.automationEventRuleRepo.insert(rule, tx));
    await upsertEventRuleConcurrencyGroup(
      { projectId: automation.projectId, eventRuleId: rule.id },
      rule.concurrency,
      now,
      deps.concurrencyGroupRepo,
      tx,
    );
  }
};

/**
 * Syncs the automation's schedules with `document`, its new latest version,
 * and each schedule's concurrency group with its schedule.
 */
export const syncAutomationSchedules = async (
  automation: AutomationEntity,
  document: AutomationDocument,
  now: Date,
  {
    automationScheduleRepo,
    concurrencyGroupRepo,
  }: {
    automationScheduleRepo: AutomationScheduleRepo;
    concurrencyGroupRepo: ConcurrencyGroupRepo;
  },
  tx: DbExecutor,
): Promise<void> => {
  const live = new Map(
    (
      await automationScheduleRepo.listLiveByAutomationId(automation.id, tx)
    ).map((schedule) => [schedule.key, schedule]),
  );
  const published = schedulesOf(document);
  const publishedKeys = new Set(published.map((settings) => settings.key));
  for (const schedule of live.values()) {
    if (!publishedKeys.has(schedule.key)) {
      await automationScheduleRepo.update(schedule.remove(now), tx);
      await deleteScheduleConcurrencyGroup(
        { projectId: automation.projectId, scheduleId: schedule.id },
        now,
        concurrencyGroupRepo,
        tx,
      );
    }
  }
  for (const settings of published) {
    const existing = live.get(settings.key);
    const synced = await (existing
      ? automationScheduleRepo.update(existing.withSettings(settings, now), tx)
      : automationScheduleRepo.insert(
          AutomationScheduleEntity.create(automation.id, settings, now),
          tx,
        ));
    await upsertScheduleConcurrencyGroup(
      { projectId: automation.projectId, scheduleId: synced.id },
      synced.concurrency,
      now,
      concurrencyGroupRepo,
      tx,
    );
  }
};

/** Makes the automation's schedules due at their next cron time after `now`, as on enable. */
export const rescheduleAutomationSchedules = async (
  schedules: readonly AutomationScheduleEntity[],
  now: Date,
  automationScheduleRepo: AutomationScheduleRepo,
  tx: DbExecutor,
): Promise<void> => {
  for (const schedule of schedules) {
    await automationScheduleRepo.update(schedule.rescheduledFrom(now), tx);
  }
};
