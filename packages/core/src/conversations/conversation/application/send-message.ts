/**
 * A person's message in a conversation (Phase 5 of
 * `docs/plans/conversations-never-end.md`, decision 15). The conversation
 * never refuses one, except when the groups a follow-up would join are full:
 *
 * 1. A next turn already waits (messages the latest live Task hasn't taken
 *    yet, or a follow-up that hasn't started) → the message joins it.
 * 2. The latest Task continues (`turns` mode, not ended, a turn left) → the
 *    message is its next turn: queued now when the Task is paused, else once
 *    its attempt ends (rule 4).
 * 3. Otherwise → a follow-up of the latest Task. It joins that Task's group
 *    instances; a full group refuses the message (409) and nothing is
 *    stored. Let in, it waits for its turn (`waiting_for_turn`) while the
 *    conversation has a turn running, else its first run is queued. A keyed
 *    conversation refuses it (409 `CONVERSATION_OWNED_BY_RUN`): its turns
 *    come from pipeline runs.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreError, ResourceNotFoundError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import type { TaskRunRepo } from "@scarn/core/tasks/task-run/application/task-run-repo";
import {
  followUpRunBase,
  holdsFloor,
} from "@scarn/core/tasks/task/application/follow-up";
import {
  resume,
  type ActedOnTask,
  type ActOnTaskDeps,
} from "@scarn/core/tasks/task/application/resume-task";
import {
  ConcurrencyGroupFullError,
  scopedToTask,
  type TaskGroup,
} from "@scarn/core/tasks/task/application/task-group";
import type { TaskEntity } from "@scarn/core/tasks/task/domain/task-entity";
import {
  continuesAfter,
  followUpOf,
} from "@scarn/core/tasks/task/domain/task-follow-up";
import {
  sendConversationMessageInputSchema,
  type SendConversationMessageInput,
} from "../contracts/conversation-contracts";
import type { ConversationEntity } from "../domain/conversation-entity";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { markGrantRequestUnanswered } from "@scarn/core/tasks/grant-request/domain/grant-request";
import type { Grant } from "@scarn/core/tasks/task/contracts/grants";
import { ConversationMessageEntity } from "../domain/conversation-message-entity";

export type SendMessageDeps = ActOnTaskDeps & {
  taskRunRepo: Pick<TaskRunRepo, "lockByConversationId">;
  taskGroup: Pick<TaskGroup, "arrive" | "groupsOf">;
};

/** What delivering a message needs, without who may send it. */
type DeliverMessageDeps = Omit<SendMessageDeps, "userAuthz">;

/** The conversation, and the Task that will take the message. */
export type SentMessage = ActedOnTask & { taskId: TaskEntity["id"] };

export type LockedConversation = {
  conversation: ConversationEntity;
  /** The conversation's newest Task. */
  latest: TaskEntity;
  /** The conversation's Tasks that haven't ended, oldest first. */
  live: TaskEntity[];
  /** The newest turn of `latest`'s runs; 0 with none. */
  latestTurn: number;
};

/**
 * Locks the conversation the way a worker's claim, yield or completion
 * does: its runs, then its newest Task, then the conversation. Two messages
 * sent at once take turns here, so at most one creates a follow-up.
 */
const lockConversation = async (
  conversationId: SendConversationMessageInput["conversationId"],
  deps: DeliverMessageDeps,
  tx: DbExecutor,
): Promise<LockedConversation | null> => {
  const id =
    sendConversationMessageInputSchema.shape.conversationId.parse(
      conversationId,
    );
  await deps.taskRunRepo.lockByConversationId(id, tx);
  const latest = await deps.taskRepo.lockByConversationId(id, tx);
  const conversation = await deps.conversationRepo.lock(id, tx);
  if (!latest || !conversation) {
    return null;
  }
  const runs = await deps.taskRunRepo.listOutlinesByTaskId(latest.id, tx);
  return {
    conversation,
    latest,
    live: await deps.taskRepo.listLiveByConversationId(id, tx),
    latestTurn: Math.max(0, ...runs.map((run) => run.turn)),
  };
};

/** Rule 1: a turn that will take the message is already waiting. */
const nextTurnWaits = async (
  locked: LockedConversation,
  deps: DeliverMessageDeps,
  tx: DbExecutor,
): Promise<boolean> => {
  if (locked.live.some((task) => !holdsFloor(task))) {
    return true;
  }
  return (
    locked.live.length > 0 &&
    locked.latest.status !== "waiting_for_person" &&
    (
      await deps.conversationRepo.listUndeliveredInbound(
        locked.conversation.id,
        tx,
      )
    ).some((message) => message.authorKind === "person")
  );
};

/**
 * Rule 2: the latest Task takes the message as its next turn. A Task still
 * waiting for a person from before turns existed (decision 26) does too.
 */
const latestContinues = ({ latest, latestTurn }: LockedConversation) =>
  latest.status === "waiting_for_person" || continuesAfter(latest, latestTurn);

/**
 * Rule 3: creates the follow-up of the latest Task, after its groups let it
 * in or put it in line; throws `ConcurrencyGroupFullError` before anything
 * is written when one is full.
 */
const createFollowUp = async (
  { latest, live }: LockedConversation,
  deps: DeliverMessageDeps,
  tx: DbExecutor,
): Promise<TaskEntity> => {
  const memberships = await deps.taskGroup.groupsOf(
    latest,
    { followed: { taskId: latest.id }, step: null, schedule: null },
    tx,
  );
  const arrival = await deps.taskGroup.arrive(memberships, tx);
  if (arrival.decision === "drop") {
    throw new ConcurrencyGroupFullError(
      scopedToTask(arrival.group, latest),
      arrival.heldBy,
      arrival.holders,
    );
  }
  const now = deps.timeProvider.now();
  const turnRunning = live.some(holdsFloor);
  const status =
    arrival.decision === "wait"
      ? "waiting_for_concurrency_slot"
      : turnRunning
        ? "waiting_for_turn"
        : "queued";
  const task = await deps.taskRepo.create(
    followUpOf(latest, { status, now }),
    tx,
  );
  await deps.taskRepo.addMemberships(task, memberships, tx);
  if (status !== "queued") {
    return task;
  }
  const run = await deps.taskRunRepo.create(
    task.startRun({
      ...(await followUpRunBase(latest.id, deps, tx)),
      status: "queued",
      now,
    }),
    tx,
  );
  deps.workNotifier.enqueued(run.projectId);
  return task;
};

/**
 * A keyed conversation belongs to the pipeline runs that name its key
 * (decision 9 of `docs/plans/slack-mention-pipelines.md`): a message may
 * answer or join a run's turn, but a follow-up would skip the pipeline.
 */
const refuseFollowUpOfRun = async (
  locked: LockedConversation,
  deps: DeliverMessageDeps,
  tx: DbExecutor,
): Promise<void> => {
  if (
    locked.conversation.key === null ||
    (await nextTurnWaits(locked, deps, tx)) ||
    latestContinues(locked)
  ) {
    return;
  }
  throw new CoreError({
    code: "CONVERSATION_OWNED_BY_RUN",
    message: `Conversation ${locked.conversation.id} belongs to pipeline runs; start a run to continue it`,
    status: 409,
    meta: { conversationId: locked.conversation.id },
  });
};

/**
 * A pending grant request the latest Task ended its turn with (an ended
 * chat's, decision 11 of `docs/plans/github-app-repo-access.md`) closes
 * `unanswered` when a message starts a follow-up instead of deciding it.
 */
const closeUnansweredRequest = async (
  latest: TaskEntity,
  deps: DeliverMessageDeps,
  tx: DbExecutor,
): Promise<void> => {
  const pending = await deps.grantRequestRepo.findPendingByTaskId(
    latest.id,
    tx,
  );
  if (pending) {
    await deps.grantRequestRepo.save(markGrantRequestUnanswered(pending), tx);
  }
};

/**
 * Stores the message `write` builds and gives it to the turn that takes it
 * (module doc). A follow-up holds `grants` on top of the latest Task's.
 */
const deliver = async (
  locked: LockedConversation,
  write: (now: Date) => ConversationMessageEntity,
  deps: DeliverMessageDeps,
  tx: DbExecutor,
  grants: readonly Grant[] = [],
): Promise<SentMessage> => {
  const { conversation, latest } = locked;
  const joins = await nextTurnWaits(locked, deps, tx);
  const continues = !joins && latestContinues(locked);
  if (!joins && !continues) {
    await closeUnansweredRequest(latest, deps, tx);
  }
  const taker =
    joins || continues
      ? (locked.live.find((task) => !holdsFloor(task)) ?? latest)
      : await createFollowUp(
          grants.length === 0
            ? locked
            : {
                ...locked,
                latest: latest.withGrants(grants, deps.timeProvider.now()),
              },
          deps,
          tx,
        );
  const now = deps.timeProvider.now();
  await deps.conversationRepo.save(conversation.acceptPersonMessage(now), tx);
  await deps.conversationRepo.insertMessage(write(now), tx);
  if (continues && latest.status === "waiting_for_person") {
    await resume(latest, deps, tx);
  }
  return { conversationId: conversation.id, taskId: taker.id };
};

/**
 * Locks the conversation `conversationId` as `sendMessage` does, for a
 * caller that delivers its own message (`deliverGrantDecision`). Null when
 * it has no Task.
 */
export const lockConversationForMessage = lockConversation;

/**
 * Approval of the grant request an ended chat's turn closed with (decision
 * 11 of `docs/plans/github-app-repo-access.md`): the decision's `system`
 * message, linked to the request, is delivered as if the approver had
 * replied, and the follow-up it starts holds `approved` on top of the
 * chat's grants. The caller locked the conversation
 * (`lockConversationForMessage`) and checked permissions.
 */
export const deliverGrantDecision = async (
  locked: LockedConversation,
  decision: {
    body: string;
    grantRequestId: UuidV7;
    approved: readonly Grant[];
  },
  deps: SendMessageDeps,
  tx: DbExecutor,
): Promise<SentMessage> =>
  await deliver(
    locked,
    (now) =>
      ConversationMessageEntity.system({
        conversationId: locked.conversation.id,
        authorUserId: deps.userAuthz.actorId,
        body: decision.body,
        grantRequestId: decision.grantRequestId,
        createdAt: now,
      }),
    deps,
    tx,
    decision.approved,
  );

/**
 * A person's message in a conversation; see the module doc for which turn
 * takes it. Needs `comments:write`. Runs in `tx`; a refused message stores
 * nothing.
 */
export const sendMessage = async (
  input: SendConversationMessageInput,
  deps: SendMessageDeps,
  tx: DbExecutor,
): Promise<Result<SentMessage, ResourceNotFoundError>> => {
  const parsed = sendConversationMessageInputSchema.parse(input);
  const locked = await lockConversation(parsed.conversationId, deps, tx);
  if (!locked) {
    return Result.err(
      new ResourceNotFoundError("Conversation", parsed.conversationId),
    );
  }
  await deps.userAuthz.requireProjectPermission({
    projectId: locked.conversation.projectId,
    permission: "comments:write",
    dbExecutor: tx,
  });
  await refuseFollowUpOfRun(locked, deps, tx);
  return Result.ok(
    await deliver(
      locked,
      (now) =>
        ConversationMessageEntity.person({
          conversationId: locked.conversation.id,
          authorUserId: deps.userAuthz.actorId,
          body: parsed.body,
          createdAt: now,
        }),
      deps,
      tx,
    ),
  );
};
