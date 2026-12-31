import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreError, ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  CodeWriteRequiredError,
  userMayWriteCode,
} from "@scarn/core/projects/project/application/code-write";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import {
  setAutomationEnabledInputSchema,
  type AutomationListItemContract,
  type EnableAutomationResult,
  type SetAutomationEnabledInput,
} from "../contracts/automation-contracts";
import type { AutomationEntity } from "../domain/automation-entity";
import type { AutomationRepo } from "./automation-repo";
import type { AutomationScheduleRepo } from "./automation-schedule-repo";
import {
  automationScheduleSummaryToContract,
  automationToContract,
} from "./automation-contract-mapper";
import {
  automationWritesRepo,
  type AutomationWritesRepoDeps,
} from "./automation-code-write";
import {
  checkScheduleLimit,
  rescheduleAutomationSchedules,
} from "./automation-schedules";
import { slackMentionChannelFilterWarnings } from "./slack-mention-checks";
import type { LibraryPackageInfo } from "../../setup/application/library-package-info";
import { loadSetupOwners } from "../../setup/application/setup-owners";
import type { SetupRepo } from "../../setup/application/setup-repo";

/** `GET /projects/:projectId/automations`: every automation in the project, in key order. */
export const listAutomations = async (
  projectId: UuidV7,
  {
    userAuthz,
    automationRepo,
    automationScheduleRepo,
    setupRepo,
    libraryPackageInfo,
    dbExecutor,
  }: {
    userAuthz: UserAuthorizationService;
    automationRepo: AutomationRepo;
    automationScheduleRepo: AutomationScheduleRepo;
    setupRepo: SetupRepo;
    libraryPackageInfo: LibraryPackageInfo;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<AutomationListItemContract[]> => {
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "executions:read",
    dbExecutor,
  });
  const resolved = await automationRepo.listByProjectId(projectId, dbExecutor);
  const summaries = await automationScheduleRepo.listSummariesByAutomationIds(
    resolved
      .filter(({ automation }) => automation.scope === "project")
      .map(({ automation }) => automation.id),
    dbExecutor,
  );
  const ownerOf = await loadSetupOwners(
    projectId,
    resolved.map(({ automation }) => automation.setupId),
    { setupRepo, libraryPackageInfo, dbExecutor },
  );
  return resolved.map((entry) => ({
    ...automationToContract(entry),
    schedules: summaries
      .filter(
        (summary) => summary.schedule.automationId === entry.automation.id,
      )
      .map((summary) =>
        automationScheduleSummaryToContract(summary, entry.automation.enabled),
      ),
    setup: ownerOf(entry.automation.setupId),
  }));
};

type SetAutomationEnabledDeps = Omit<
  AutomationWritesRepoDeps,
  "automationRepo"
> & {
  userAuthz: UserAuthorizationService;
  projectRepo: Pick<ProjectRepo, "loadAccess">;
  automationRepo: AutomationRepo;
  automationScheduleRepo: AutomationScheduleRepo;
  timeProvider: TimeProvider;
  dbExecutor?: DbExecutor | undefined;
};

export type EnableAutomationDeps = Omit<
  SetAutomationEnabledDeps,
  "userAuthz" | "dbExecutor"
>;

/**
 * Enables a locked project automation inside the caller's transaction and
 * records who enabled it: fails when the project would go over its schedule
 * limit, or with `CODE_WRITE_REQUIRED` when a target writes to the repo and
 * `byUserId` lacks `code:write`, and makes the schedules due at their next
 * cron time.
 */
export const enableAutomation = async (
  automation: AutomationEntity,
  byUserId: UuidV7,
  deps: EnableAutomationDeps,
  tx: DbExecutor,
): Promise<Result<AutomationEntity, CoreError>> => {
  const { automationRepo, automationScheduleRepo, timeProvider } = deps;
  if (
    (await automationWritesRepo(automation, deps, tx)) &&
    !(await userMayWriteCode(automation.projectId, byUserId, deps, tx))
  ) {
    return Result.err(
      new CodeWriteRequiredError(
        `Automation ${automation.key} starts work that writes to the project's repo, so enabling it needs the code:write permission on this project`,
        { automationKey: automation.key },
      ),
    );
  }
  const schedules = await automationScheduleRepo.listLiveByAutomationId(
    automation.id,
    tx,
  );
  const overLimit = await checkScheduleLimit(
    automation,
    schedules.length,
    automationScheduleRepo,
    tx,
  );
  if (overLimit) {
    return Result.err(overLimit);
  }
  const now = timeProvider.now();
  await rescheduleAutomationSchedules(
    schedules,
    now,
    automationScheduleRepo,
    tx,
  );
  return Result.ok(
    await automationRepo.update(automation.enable(byUserId, now), tx),
  );
};

/**
 * `POST /projects/:projectId/automations/:key/enable|disable`. Only project
 * automations can be enabled: a work-item automation is a `400`. Enabling
 * records the caller as who enabled it and makes the automation's schedules
 * due at their next cron time, with no backfill, and fails when the project would go over its schedule limit.
 * Disabling leaves the schedules as they are; the tick skips them. An
 * automation whose latest version is unreadable can be disabled, not enabled.
 * Enabling an automation warns about each `slack.mention` route that doesn't
 * filter by channel; disabling never warns.
 */
export const setAutomationEnabled = async (
  input: SetAutomationEnabledInput,
  deps: SetAutomationEnabledDeps,
): Promise<
  Result<EnableAutomationResult, ResourceNotFoundError | CoreError>
> => {
  const { userAuthz, automationRepo, timeProvider, dbExecutor } = deps;
  const { projectId, key, enabled } =
    setAutomationEnabledInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
    dbExecutor,
  });
  const run = async (
    tx: DbExecutor,
  ): Promise<
    Result<EnableAutomationResult, ResourceNotFoundError | CoreError>
  > => {
    const automation = await automationRepo.lockByKey(projectId, key, tx);
    if (!automation) {
      return Result.err(new ResourceNotFoundError("Automation", key));
    }
    if (automation.scope !== "project") {
      return Result.err(
        new CoreError({
          code: "AUTOMATION_NOT_PROJECT_SCOPE",
          message: `'${key}' is a work-item automation; attach it to a work item instead of enabling it`,
          status: 400,
        }),
      );
    }
    let updated = automation;
    if (automation.enabled !== enabled) {
      const changed = enabled
        ? await enableAutomation(automation, userAuthz.actorId, deps, tx)
        : Result.ok(
            await automationRepo.update(
              automation.disable(timeProvider.now()),
              tx,
            ),
          );
      if (!changed.ok) {
        return changed;
      }
      updated = changed.value;
    }
    const latestVersion = enabled
      ? await automationRepo.loadLatestActiveVersion(updated.id, tx)
      : await automationRepo.loadLatestActiveVersionIfReadable(updated.id, tx);
    return Result.ok({
      ...automationToContract({ automation: updated, latestVersion }),
      warnings:
        enabled && latestVersion
          ? slackMentionChannelFilterWarnings(latestVersion.document)
          : [],
    });
  };
  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};
