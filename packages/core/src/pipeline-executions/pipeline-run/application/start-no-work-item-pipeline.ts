import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { PipelineExecutionContract } from "../contracts/pipeline-run-contracts";
import {
  createPipelineRun,
  type CreatePipelineRunDeps,
  type CreatePipelineRunError,
  type PipelineRunStarter,
} from "./create-pipeline-run";
import { admit, type RunLimit, type RunOwner } from "./run-admission";

export type StartNoWorkItemPipelineDeps = Omit<
  CreatePipelineRunDeps,
  "userAuthz" | "dbExecutor"
> & {
  /** The system actor: an owner's run acts without a user's permissions. */
  systemAuthz: UserAuthorizationService;
};

export type StartNoWorkItemPipelineCommand = {
  projectId: UuidV7;
  /** The pipeline's key (`target.to`). */
  pipelineKey: string;
  /** The resolved target args. */
  input: AnyJsonObject;
  conversationKey?: string | null | undefined;
  owner: RunOwner;
  limit: RunLimit;
  starter: Extract<PipelineRunStarter, { automationId: UuidV7 }>;
};

export type StartNoWorkItemPipelineResult =
  | { outcome: "started"; run: PipelineExecutionContract }
  /** Created held; the owner's `promoteNext` starts it when a run ends. */
  | { outcome: "held"; run: PipelineExecutionContract }
  /** The owner has `max` runs started and `waiting` held, oldest first. */
  | { outcome: "skipped"; heldBy: UuidV7[] }
  /**
   * Nothing was created: no active pipeline has the key
   * (`AUTOMATION_PIPELINE_NOT_FOUND`), it has no current version, or the
   * input doesn't fit it.
   */
  | {
      outcome: "failed";
      error: CreatePipelineRunError | CoreValidationError;
    };

/**
 * Starts a `pipeline` target of an event with no work item (a schedule
 * rule, a Slack mention), in `tx`: finds the pipeline by key, asks `admit`
 * whether the owner's run starts now, is created held or is skipped
 * (ADR 0026 decision 13), and creates it with the system actor.
 */
export const startNoWorkItemPipeline = async (
  command: StartNoWorkItemPipelineCommand,
  deps: StartNoWorkItemPipelineDeps,
  tx: DbExecutor,
): Promise<StartNoWorkItemPipelineResult> => {
  const handle = await deps.pipelineGraphRepo.findHandleByKey(
    command.projectId,
    command.pipelineKey,
    tx,
  );
  if (!handle || handle.isArchived) {
    return {
      outcome: "failed",
      error: new CoreValidationError(
        `No active pipeline has the key ${command.pipelineKey}`,
        "AUTOMATION_PIPELINE_NOT_FOUND",
      ),
    };
  }
  const admission = await admit(command.owner, command.limit, deps, tx);
  if (admission.decision === "skip") {
    return { outcome: "skipped", heldBy: admission.heldBy };
  }
  const hold = admission.decision === "hold";
  const created = await createPipelineRun(
    {
      projectId: command.projectId,
      pipeline: handle.id,
      workItemId: null,
      input: command.input,
      conversationKey: command.conversationKey,
      startedBy: command.starter,
      hold,
    },
    { ...deps, userAuthz: deps.systemAuthz, dbExecutor: tx },
  );
  if (!created.ok) {
    return { outcome: "failed", error: created.error };
  }
  return { outcome: hold ? "held" : "started", run: created.value };
};
