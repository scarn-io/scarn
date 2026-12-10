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
 *    conversation has a turn running, else its first run is queued.
 */
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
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
import {
  ConversationMessageEntity,
  type ConversationMessageExternalAuthor,
  type PersonAuthor,
} from "../domain/conversation-message-entity";

export type SendMessageDeps = ActOnTaskDeps & {
  taskRunRepo: Pick<TaskRunRepo, "lockByConversationId">;
  taskGroup: Pick<TaskGroup, "arrive" | "groupsOf">;
};

/** What delivering a message needs, without who may send it. */
type DeliverMessageDeps = Omit<SendMessageDeps, "userAuthz">;
export type SendMessageFromIntegrationDeps = DeliverMessageDeps;

/** The conversation, and the Task that will take the message. */
export type SentMessage = ActedOnTask & { taskId: TaskEntity["id"] };

type LockedConversation = {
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
      arrival.group,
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

/** Stores the message and gives it to the turn that takes it (module doc). */
const deliver = async (
  locked: LockedConversation,
  message: { body: string; author: PersonAuthor },
  deps: DeliverMessageDeps,
  tx: DbExecutor,
): Promise<SentMessage> => {
  const { conversation, latest } = locked;
  const joins = await nextTurnWaits(locked, deps, tx);
  const continues = !joins && latestContinues(locked);
  const taker =
    joins || continues
      ? (locked.live.find((task) => !holdsFloor(task)) ?? latest)
      : await createFollowUp(locked, deps, tx);
  const now = deps.timeProvider.now();
  await deps.conversationRepo.save(conversation.acceptPersonMessage(now), tx);
  await deps.conversationRepo.insertMessage(
    ConversationMessageEntity.person({
      conversationId: conversation.id,
      ...message.author,
      body: message.body,
      createdAt: now,
    }),
    tx,
  );
  if (continues && latest.status === "waiting_for_person") {
    await resume(latest, deps, tx);
  }
  return { conversationId: conversation.id, taskId: taker.id };
};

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
  return Result.ok(
    await deliver(
      locked,
      {
        body: parsed.body,
        author: { authorUserId: deps.userAuthz.actorId },
      },
      deps,
      tx,
    ),
  );
};

/**
 * `sendMessage` on behalf of someone outside Scarn, through a project
 * integration (a bound Slack thread; `explicit-chats.md` decision 14):
 * `author` writes the message and a follow-up it starts is the latest
 * Task's, so it keeps that Task's starter and chat config. The caller has
 * already decided the message is allowed (being in a mapped channel is the
 * permission) and that the conversation is the integration's.
 */
export const sendMessageFromIntegration = async (
  input: SendConversationMessageInput,
  author: ConversationMessageExternalAuthor,
  deps: DeliverMessageDeps,
  tx: DbExecutor,
): Promise<Result<SentMessage, ResourceNotFoundError>> => {
  const parsed = sendConversationMessageInputSchema.parse(input);
  const locked = await lockConversation(parsed.conversationId, deps, tx);
  if (!locked) {
    return Result.err(
      new ResourceNotFoundError("Conversation", parsed.conversationId),
    );
  }
  return Result.ok(
    await deliver(
      locked,
      { body: parsed.body, author: { authorExternal: author } },
      deps,
      tx,
    ),
  );
};
