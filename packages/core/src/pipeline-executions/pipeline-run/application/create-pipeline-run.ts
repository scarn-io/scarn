import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  CoreValidationError,
  ResourceConflictError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type {
  ProjectPermissionGrant,
  UserAuthorizationService,
} from "@scarn/core/access/authorization/application/user-authorization-service";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import { parseWorkItemId } from "@scarn/core/work-items/work-item/domain/work-item-id";
import { validateRunInput } from "@scarn/shared-core/pipelines";
import type { PipelineExecutionContract } from "../contracts/pipeline-run-contracts";
import { PipelineRunEntity } from "../domain/pipeline-run-entity";
import type { RunCompletion } from "../domain/run-completion";
import { automationEnablerCodeWriteError } from "@scarn/core/pipeline-definitions/automation/application/automation-code-write";
import { pipelineVersionWritesRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-version-writes-repo";
import {
  CodeWriteRequiredError,
  membershipMayWriteCode,
} from "@scarn/core/projects/project/application/code-write";
import { advancePipelineRun } from "./advance-pipeline-run";
import {
  projectPipelineRunsToContracts,
  type PipelineRunReadDeps,
} from "./pipeline-run-contract-mapper";
import { reportRunCompletions } from "./report-run-completion";
import type { TaskAndAdvanceDeps } from "./task-and-advance";

/**
 * Who started a run. `actor` records `userAuthz.actorId` as the run's
 * `triggeredByUserId`. `system` stores null, for runs a system path starts
 * on a user's behalf (default pipeline assignment during integration sync).
 * `{ automationId }` stores null and records the automation that started the
 * run, plus the schedule and the cron time it runs for when a schedule rule
 * fired it, the event rule when an integration event started it, or the
 * Slack thread and event when a mention started it.
 */
export type PipelineRunStarter =
  | "actor"
  | "system"
  | {
      automationId: UuidV7;
      schedule?: { scheduleId: UuidV7; scheduledFor: Date };
      eventRuleId?: UuidV7;
      slack?: { threadId: UuidV7; eventId: string };
    };

export type CreatePipelineRunCommand = {
  projectId: UuidV7;
  /** The pipeline graph id. */
  pipeline: UuidV7;
  /** A version number; the active version when omitted. */
  version?: number | undefined;
  workItemId: UuidV7 | null;
  /** The resolved input, checked against the version's `inputSchema`. */
  input: AnyJsonObject;
  /** Resolved rule default for steps without their own conversation key. */
  conversationKey?: string | null | undefined;
  startedBy: PipelineRunStarter;
  /**
   * Create the run held (decision 13): `active`, `startedAt` null and not
   * advanced, for its owner's `promoteNext` to start later.
   */
  hold?: boolean;
};

export type CreatePipelineRunDeps = TaskAndAdvanceDeps &
  PipelineRunReadDeps & {
    userAuthz: UserAuthorizationService;
    pipelineGraphRepo: PipelineGraphRepo;
  };

export type CreatePipelineRunError =
  | ResourceNotFoundError
  | CoreValidationError
  | ResourceConflictError
  | CodeWriteRequiredError;

/**
 * Null when the run's starter may start a run that writes to the repo
 * (decision 7): a person needs `code:write`, an automation needs whoever
 * enabled it to hold it. A `system` start isn't checked.
 */
const starterCodeWriteError = async (
  startedBy: PipelineRunStarter,
  grant: ProjectPermissionGrant,
  deps: CreatePipelineRunDeps,
  tx: DbExecutor,
): Promise<CodeWriteRequiredError | null> => {
  if (startedBy === "system") return null;
  if (startedBy === "actor") {
    return membershipMayWriteCode(grant.membership)
      ? null
      : new CodeWriteRequiredError(
          "This pipeline has a step that writes to the project's repo, which needs the code:write permission on this project",
        );
  }
  return await automationEnablerCodeWriteError(
    startedBy.automationId,
    deps,
    tx,
  );
};

/**
 * Starts a run of the pipeline's active version (or `version`), optionally
 * about a work item: checks `input` against the version's `inputSchema`
 * (`PIPELINE_RUN_INPUT_INVALID`), inserts the run, then advances it with
 * `start` in the same transaction. Only one open run per work item and
 * pipeline; a run with no work item has no such rule. A version with a step
 * that writes to the repo needs its starter to hold `code:write`, or for an
 * automation whoever enabled it (`CODE_WRITE_REQUIRED`). With `hold`, the run
 * is created but not started.
 */
export const createPipelineRun = async (
  command: CreatePipelineRunCommand,
  deps: CreatePipelineRunDeps,
): Promise<Result<PipelineExecutionContract, CreatePipelineRunError>> => {
  const grant = await deps.userAuthz.requireProjectPermission({
    projectId: command.projectId,
    permission: "executions:write",
    dbExecutor: deps.dbExecutor,
  });
  const { startedBy, workItemId } = command;
  if (
    command.conversationKey !== undefined &&
    command.conversationKey !== null &&
    (typeof command.conversationKey !== "string" || command.conversationKey.trim() === "")
  ) {
    return Result.err(new CoreValidationError(
      "The rule's conversation key must be a non-empty string",
      "PIPELINE_RUN_CONVERSATION_KEY_INVALID",
    ));
  }

  const db: DbExecutor = deps.dbExecutor ?? getDb();
  let completions: RunCompletion[] = [];
  const created = await db.transaction(
    async (tx): Promise<Result<PipelineRunEntity, CreatePipelineRunError>> => {
      const handle = await deps.pipelineGraphRepo.loadHandle(
        command.pipeline,
        tx,
      );
      if (!handle || handle.projectId !== command.projectId) {
        return Result.err(
          new ResourceNotFoundError("Pipeline graph", command.pipeline),
        );
      }
      if (handle.isArchived) {
        return Result.err(
          new CoreValidationError(
            "An archived pipeline can't be run",
            "PIPELINE_GRAPH_ARCHIVED",
          ),
        );
      }
      const version =
        command.version === undefined
          ? handle.currentVersionId
            ? await deps.pipelineGraphVersionRepo.load(
                handle.currentVersionId,
                tx,
              )
            : null
          : await deps.pipelineGraphVersionRepo.loadByNumber(
              handle.id,
              command.version,
              tx,
            );
      if (!version) {
        return command.version === undefined
          ? Result.err(
              new CoreValidationError(
                "Pipeline has no active version",
                "PIPELINE_GRAPH_NO_CURRENT_VERSION",
              ),
            )
          : Result.err(
              new ResourceNotFoundError(
                "Pipeline graph version",
                `${handle.key}@${String(command.version)}`,
              ),
            );
      }
      if (version.status === "draft") {
        return Result.err(
          new CoreValidationError(
            `Version ${String(version.version)} of pipeline "${handle.key}" is a draft and can't be run`,
            "PIPELINE_GRAPH_VERSION_DRAFT",
          ),
        );
      }

      const problems = validateRunInput(
        command.input,
        version.definitionJson.inputSchema,
      );
      if (problems.length > 0) {
        return Result.err(
          new CoreValidationError(
            `The input doesn't fit pipeline "${handle.key}": ${problems.map((problem) => problem.message).join("; ")}`,
            "PIPELINE_RUN_INPUT_INVALID",
            { problems },
          ),
        );
      }

      if (await pipelineVersionWritesRepo(version, deps, tx)) {
        const refused = await starterCodeWriteError(startedBy, grant, deps, tx);
        if (refused) return Result.err(refused);
      }

      if (workItemId !== null) {
        const existing =
          await deps.pipelineRunRepo.listByWorkItemAndPipelineGraphId(
            parseWorkItemId(workItemId),
            handle.id,
            tx,
          );
        if (existing.some((run) => run.isOpen)) {
          return Result.err(
            new ResourceConflictError(
              "Pipeline run",
              `${workItemId}/${handle.id}`,
            ),
          );
        }
      }

      const now = deps.timeProvider.now();
      const automation = typeof startedBy === "object" ? startedBy : null;
      const run = await deps.pipelineRunRepo.create(
        PipelineRunEntity.create({
          projectId: command.projectId,
          workItemId,
          pipelineGraphId: handle.id,
          pipelineGraphVersionId: version.id,
          status: "active",
          inputJson: command.input,
          conversationKey: command.conversationKey,
          triggeredByUserId:
            startedBy === "actor" ? deps.userAuthz.actorId : null,
          startedByAutomationId: automation?.automationId ?? null,
          startedByScheduleId: automation?.schedule?.scheduleId ?? null,
          startedByEventRuleId: automation?.eventRuleId ?? null,
          scheduledFor: automation?.schedule?.scheduledFor ?? null,
          startedBySlackThreadId: automation?.slack?.threadId ?? null,
          startedBySlackEventId: automation?.slack?.eventId ?? null,
          startedAt: command.hold ? null : now,
          createdAt: now,
          updatedAt: now,
        }),
        tx,
      );
      if (command.hold) {
        return Result.ok(run);
      }
      const started = await advancePipelineRun(
        run.id,
        { type: "start" },
        deps,
        tx,
      );
      if (!started.ok) {
        throw started.error;
      }
      completions = started.value.completions;
      return Result.ok(started.value.run);
    },
  );
  if (!created.ok) {
    return created;
  }
  if (!deps.dbExecutor) {
    deps.outbox.kickAfterCommit();
    await reportRunCompletions(completions, deps);
  }
  const [contract] = await projectPipelineRunsToContracts(
    [created.value],
    deps,
  );
  return contract
    ? Result.ok(contract)
    : Result.err(new ResourceNotFoundError("Pipeline run", created.value.id));
};
