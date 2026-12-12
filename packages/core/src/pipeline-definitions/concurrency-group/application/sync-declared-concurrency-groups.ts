/**
 * Keeps the group rows that steps and schedules declare in step with them
 * (decision 11 of `docs/plans/named-concurrency-groups.md`).
 *
 * - A step key's group holds the limit and `per` of its latest active
 *   version; `per` changes only while no live Task holds the group. With no
 *   active version left it keeps its last limit; a key with none yet takes
 *   the limit of the version just written.
 * - A schedule's group holds the schedule's `concurrency`. A removed
 *   schedule's group is soft deleted and keeps its last limit.
 */
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import {
  stepConcurrencyLimit,
  stepConcurrencyPer,
} from "@scarn/core/pipeline-definitions/step-definition/domain/step-concurrency";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import {
  ConcurrencyGroupEntity,
  type ConcurrencyGroupLimit,
} from "../domain/concurrency-group-entity";
import { CoreValidationError } from "@scarn/core/lib/errors";
import {
  MAX_RULE_CONCURRENCY_GROUPS,
  type ScheduleSettings,
} from "@scarn/sdk/contracts/automation-document";
import { ConcurrencyGroupNeedsWorkItemError } from "../domain/concurrency-group-needs-work-item-error";
import { ConcurrencyGroupNotFoundError } from "../domain/concurrency-group-not-found-error";
import { ConcurrencyGroupScopeChangedError } from "../domain/concurrency-group-scope-changed-error";
import type { ConcurrencyGroupRepo } from "./concurrency-group-repo";

/**
 * Updates the group of `written`'s step key after a version of it was
 * created, published or archived. A change of `per` while live Tasks hold the group throws
 * `ConcurrencyGroupScopeChangedError` (decision 12).
 */
export const syncStepConcurrencyGroup = async (
  written: StepDefinitionEntity,
  now: Date,
  deps: {
    concurrencyGroupRepo: ConcurrencyGroupRepo;
    stepDefinitionRepo: StepDefinitionRepo;
  },
  tx: DbExecutor,
): Promise<void> => {
  const locked = await deps.concurrencyGroupRepo.lockOrCreate(
    ConcurrencyGroupEntity.create({
      projectId: written.projectId,
      kind: "step",
      name: written.key,
      per: stepConcurrencyPer(written.concurrency),
      limit: stepConcurrencyLimit(written.concurrency),
      now,
    }),
    tx,
  );
  const [latestActive] = await deps.stepDefinitionRepo.listLatestActiveByKeys(
    written.projectId,
    [written.key],
    tx,
  );
  if (!latestActive) {
    return;
  }
  const per = stepConcurrencyPer(latestActive.concurrency);
  if (per !== locked.per) {
    const liveTasks = await deps.concurrencyGroupRepo.countLiveMembers(
      locked.id,
      tx,
    );
    if (liveTasks > 0) {
      throw new ConcurrencyGroupScopeChangedError({
        kind: "step",
        name: locked.name,
        from: locked.per,
        to: per,
        liveTasks,
      });
    }
  }
  await deps.concurrencyGroupRepo.upsert(
    ConcurrencyGroupEntity.create({
      projectId: locked.projectId,
      kind: "step",
      name: locked.name,
      per,
      limit: stepConcurrencyLimit(latestActive.concurrency),
      now,
    }),
    tx,
  );
};

/** Writes a live event rule's project-wide group. */
export const upsertEventRuleConcurrencyGroup = async (
  rule: { projectId: UuidV7; eventRuleId: UuidV7 },
  limit: ConcurrencyGroupLimit,
  now: Date,
  concurrencyGroupRepo: ConcurrencyGroupRepo,
  tx: DbExecutor,
): Promise<void> => {
  await concurrencyGroupRepo.upsert(
    ConcurrencyGroupEntity.create({
      projectId: rule.projectId,
      kind: "event_rule",
      name: rule.eventRuleId,
      per: "project",
      limit,
      now,
    }),
    tx,
  );
};

export const deleteEventRuleConcurrencyGroup = async (
  rule: { projectId: UuidV7; eventRuleId: UuidV7 },
  now: Date,
  concurrencyGroupRepo: ConcurrencyGroupRepo,
  tx: DbExecutor,
): Promise<void> => {
  await concurrencyGroupRepo.softDelete(
    { projectId: rule.projectId, kind: "event_rule", name: rule.eventRuleId },
    now,
    tx,
  );
};

/** Writes a live schedule's group. */
export const upsertScheduleConcurrencyGroup = async (
  schedule: { projectId: UuidV7; scheduleId: UuidV7 },
  limit: ConcurrencyGroupLimit,
  now: Date,
  concurrencyGroupRepo: ConcurrencyGroupRepo,
  tx: DbExecutor,
): Promise<void> => {
  await concurrencyGroupRepo.upsert(
    ConcurrencyGroupEntity.create({
      projectId: schedule.projectId,
      kind: "schedule",
      name: schedule.scheduleId,
      per: "project",
      limit,
      now,
    }),
    tx,
  );
};

/** Soft deletes a removed schedule's group, keeping its last limit. */
export const deleteScheduleConcurrencyGroup = async (
  schedule: { projectId: UuidV7; scheduleId: UuidV7 },
  now: Date,
  concurrencyGroupRepo: ConcurrencyGroupRepo,
  tx: DbExecutor,
): Promise<void> => {
  await concurrencyGroupRepo.softDelete(
    {
      projectId: schedule.projectId,
      kind: "schedule",
      name: schedule.scheduleId,
    },
    now,
    tx,
  );
};

/**
 * Checks that every named group `written` references is a live group of
 * its project, share-locking them so a delete waits for this publish (and
 * then sees the reference). An archived version starts no Tasks, so it
 * isn't checked. Throws `ConcurrencyGroupNotFoundError` (decision 12).
 */
export const assertStepConcurrencyGroupsExist = async (
  written: StepDefinitionEntity,
  concurrencyGroupRepo: Pick<ConcurrencyGroupRepo, "findNamedForShare">,
  tx: DbExecutor,
): Promise<void> => {
  if (written.status === "archived" || written.concurrencyGroups.length === 0) {
    return;
  }
  const live = new Set(
    (
      await concurrencyGroupRepo.findNamedForShare(
        { projectId: written.projectId, names: written.concurrencyGroups },
        tx,
      )
    )
      .filter((group) => !group.isDeleted)
      .map((group) => group.name),
  );
  const missing = written.concurrencyGroups.filter((name) => !live.has(name));
  if (missing.length > 0) {
    throw new ConcurrencyGroupNotFoundError(missing);
  }
};

/**
 * Checks the named groups a publish's schedule rules join: at most
 * {@link MAX_RULE_CONCURRENCY_GROUPS} per rule, each a live
 * `per: "project"` group of the project (decision 12). Share-locks them as
 * {@link assertStepConcurrencyGroupsExist} does.
 */
export const checkScheduleConcurrencyGroups = async (
  projectId: UuidV7,
  schedules: readonly Pick<ScheduleSettings, "key" | "concurrencyGroups">[],
  concurrencyGroupRepo: Pick<ConcurrencyGroupRepo, "findNamedForShare">,
  tx: DbExecutor,
  ruleKind: "Schedule" | "Event" = "Schedule",
): Promise<CoreValidationError | null> => {
  const overCap = schedules.find(
    (schedule) =>
      schedule.concurrencyGroups.length > MAX_RULE_CONCURRENCY_GROUPS,
  );
  if (overCap) {
    return new CoreValidationError(
      `${ruleKind} rule "${overCap.key}" can join at most ${String(MAX_RULE_CONCURRENCY_GROUPS)} named concurrency group; it names ${String(overCap.concurrencyGroups.length)}`,
      "CONCURRENCY_GROUP_LIMIT_EXCEEDED",
      {
        ...(ruleKind === "Schedule"
          ? { scheduleKey: overCap.key }
          : { eventRuleKey: overCap.key }),
        concurrencyGroups: [...overCap.concurrencyGroups],
        max: MAX_RULE_CONCURRENCY_GROUPS,
      },
    );
  }
  const names = [
    ...new Set(schedules.flatMap((schedule) => schedule.concurrencyGroups)),
  ];
  if (names.length === 0) {
    return null;
  }
  const live = new Map(
    (await concurrencyGroupRepo.findNamedForShare({ projectId, names }, tx))
      .filter((group) => !group.isDeleted)
      .map((group) => [group.name, group]),
  );
  const missing = names.filter((name) => !live.has(name));
  if (missing.length > 0) {
    return new ConcurrencyGroupNotFoundError(missing);
  }
  for (const schedule of schedules) {
    for (const name of schedule.concurrencyGroups) {
      if (live.get(name)?.per !== "project") {
        if (ruleKind === "Event") {
          return new CoreValidationError(
            `Event rule "${schedule.key}" can't join concurrency group "${name}": it is per work item, and an integration event has no work item. Use a group with per: "project".`,
            "CONCURRENCY_GROUP_NEEDS_WORK_ITEM",
            { name, eventRuleKey: schedule.key },
          );
        }
        return new ConcurrencyGroupNeedsWorkItemError({
          name,
          scheduleKey: schedule.key,
        });
      }
    }
  }
  return null;
};
