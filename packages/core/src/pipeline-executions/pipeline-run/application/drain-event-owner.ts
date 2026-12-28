import { parseUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { startHeldStandaloneConversationTurn } from "@scarn/core/conversations/conversation/application/standalone-conversation-turns";
import type { StandaloneConversationTurnsDeps } from "@scarn/core/conversations/conversation/application/standalone-conversation-turns";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { TaskGroup } from "@scarn/core/tasks/task/application/task-group";
import {
  createTaskForHeldVisit,
  type AdvanceOutcome,
  type AdvancePipelineRunDeps,
} from "./advance-pipeline-run";
import type {
  EventOwnerWakeup,
  ConversationTurnWakeup,
  GroupSlotWakeup,
} from "../contracts/event-owner-wakeup-stored";
import {
  listEventOwnerWaiters,
  listStandaloneReservationGroups,
} from "../infra/event-owner-waiters";
import { promoteNext } from "./promote-held-runs";
import {
  readEventRuleAdmissionLimit,
  readEventRuleOccupancy,
} from "../infra/event-rule-admission-queries";

class IneligibleCandidate extends Error {
  constructor(
    readonly wakeup: EventOwnerWakeup | ConversationTurnWakeup | null = null,
    readonly dedupeKey?: string,
  ) {
    super("Ineligible event owner candidate");
  }
}

export type DrainEventOwnerDeps = AdvancePipelineRunDeps &
  StandaloneConversationTurnsDeps & {
    taskGroup: TaskGroup;
    eventOwnerWakeup: NonNullable<AdvancePipelineRunDeps["eventOwnerWakeup"]>;
    groupSlotWakeup: (
      group: GroupSlotWakeup,
      tx: DbTransaction,
    ) => Promise<void>;
    conversationTurnWakeup: (
      conversation: ConversationTurnWakeup,
      tx: DbTransaction,
      dedupeKey?: string,
    ) => Promise<void>;
  };

const earlierConversationOwner = async (
  conversationId: string,
  owner: EventOwnerWakeup,
  deps: DrainEventOwnerDeps,
  tx: DbTransaction,
): Promise<IneligibleCandidate> => {
  const id = parseUuidV7(conversationId);
  await deps.conversationRepo.lock(id, tx);
  if ((await deps.taskRepo.listLiveByConversationId(id, tx)).length > 0) {
    return new IneligibleCandidate();
  }
  const [head] = await deps.standaloneConversationTurnRepo.listHeld(id, tx);
  if (!head) return new IneligibleCandidate();
  const headRow =
    head.kind === "standalone"
      ? await deps.standaloneConversationTurnRepo.load(head.turnId, tx)
      : await deps.pipelineRunRepo.load(head.pipelineRunId, tx);
  const headOwner = headRow?.startedByEventRuleId ?? null;
  const headScope = headRow?.admissionScope ?? "";
  if (headOwner === owner.eventRuleId && headScope === owner.scope)
    return new IneligibleCandidate();
  const headId = head.kind === "standalone" ? head.turnId : head.visitId;
  return new IneligibleCandidate(
    headOwner
      ? { projectId: owner.projectId, eventRuleId: headOwner, scope: headScope }
      : { projectId: owner.projectId, conversationId: id },
    `conversation-head:${id}:${headId}`,
  );
};

/** The caller owns only this event owner's advisory mutex on entry. */
export const drainEventOwner = async (
  owner: EventOwnerWakeup,
  deps: DrainEventOwnerDeps,
  tx: DbTransaction,
): Promise<AdvanceOutcome[]> => {
  const outcomes: AdvanceOutcome[] = [];
  const limit = await readEventRuleAdmissionLimit(owner, tx);
  if (!limit) return outcomes;
  const candidates = await listEventOwnerWaiters(owner, tx);
  for (const candidate of candidates) {
    try {
      const outcome = await tx.transaction(async (savepoint) => {
        if (candidate.kind === "visit") {
          const advanced = await createTaskForHeldVisit(
            {
              pipelineRunId: parseUuidV7(candidate.pipelineRunId),
              visitId: parseUuidV7(candidate.id),
            },
            deps,
            savepoint,
          );
          const stillHeld = (
            await listEventOwnerWaiters(owner, savepoint)
          ).some((waiter) => waiter.id === candidate.id);
          if (stillHeld) {
            throw candidate.conversationId
              ? await earlierConversationOwner(
                  candidate.conversationId,
                  owner,
                  deps,
                  savepoint,
                )
              : new IneligibleCandidate();
          }
          return advanced;
        }
        if (candidate.kind === "turn") {
          const groups = await listStandaloneReservationGroups(
            parseUuidV7(candidate.id),
            savepoint,
          );
          await startHeldStandaloneConversationTurn(
            parseUuidV7(candidate.id),
            deps,
            savepoint,
            true,
          );
          const turn = await deps.standaloneConversationTurnRepo.load(
            parseUuidV7(candidate.id),
            savepoint,
          );
          if (turn?.state === "pending") {
            throw await earlierConversationOwner(
              turn.conversationId,
              owner,
              deps,
              savepoint,
            );
          }
          if (turn?.state === "skipped") {
            for (const group of groups) {
              await deps.groupSlotWakeup(
                {
                  projectId: owner.projectId,
                  concurrencyGroupId: parseUuidV7(group.concurrencyGroupId),
                  scope: group.scope,
                },
                savepoint,
              );
            }
          }
          return null;
        }
        if (
          (await readEventRuleOccupancy(owner, savepoint)).holding >= limit.max
        ) {
          throw new IneligibleCandidate();
        }
        if (candidate.kind === "task") {
          if (
            !(await deps.taskGroup.promoteEventTask(
              parseUuidV7(candidate.id),
              owner,
              savepoint,
            ))
          )
            throw new IneligibleCandidate();
          return null;
        }
        return promoteNext(
          { eventRuleId: owner.eventRuleId, scope: owner.scope },
          deps,
          savepoint,
        );
      });
      if (outcome) outcomes.push(outcome);
      if (
        (candidate.kind === "turn" || candidate.kind === "visit") &&
        candidate.conversationId
      ) {
        await deps.conversationTurnWakeup(
          {
            projectId: owner.projectId,
            conversationId: parseUuidV7(candidate.conversationId),
          },
          tx,
        );
      }
      await deps.eventOwnerWakeup(owner, tx);
      return outcomes;
    } catch (error) {
      if (!(error instanceof IneligibleCandidate)) throw error;
      if (error.wakeup) {
        if ("eventRuleId" in error.wakeup) {
          await deps.eventOwnerWakeup(error.wakeup, tx, error.dedupeKey);
        } else {
          await deps.conversationTurnWakeup(error.wakeup, tx, error.dedupeKey);
        }
      }
    }
  }
  return outcomes;
};
