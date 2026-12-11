import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { normalizeDate } from "@scarn/core/work-items/work-item/domain/date-utils";

/**
 * `working`: the agent has the floor. `queued`: a person wrote and the
 * agent's next turn waits for those messages; more join it until they are
 * delivered. `idle`: nothing is pending; whether a person is awaited is the
 * latest Task's own status (`waiting_for_person`), not the conversation's.
 * A conversation never ends.
 */
export const conversationStatusValues = ["working", "queued", "idle"] as const;

export type ConversationStatus = (typeof conversationStatusValues)[number];

export type ConversationEntityProps = {
  id: UuidV7;
  projectId: UuidV7;
  /** Null for a conversation that isn't on a work item. */
  workItemId: UuidV7 | null;
  status: ConversationStatus;
  /** A keyed conversation's project-scoped key; null when a Task opened it. */
  key?: string | null | undefined;
  createdAt?: Date | string | null | undefined;
  updatedAt?: Date | string | null | undefined;
};

/**
 * A conversation between an agent and people. It knows nothing of pipeline
 * runs: a step visit points at its conversation.
 */
export class ConversationEntity {
  public readonly id: UuidV7;
  public readonly projectId: UuidV7;
  public readonly workItemId: UuidV7 | null;
  public readonly status: ConversationStatus;
  public readonly key: string | null;
  public readonly createdAt: Date | null | undefined;
  public readonly updatedAt: Date | null | undefined;

  private constructor(props: ConversationEntityProps) {
    this.id = parseUuidV7(props.id);
    this.projectId = parseUuidV7(props.projectId);
    this.workItemId =
      props.workItemId === null ? null : parseUuidV7(props.workItemId);
    this.status = props.status;
    this.key = props.key ?? null;
    this.createdAt = normalizeDate(props.createdAt);
    this.updatedAt = normalizeDate(props.updatedAt);
  }

  /** A conversation the agent opens by ending its first turn: nothing pending. */
  static start(props: {
    id?: UuidV7 | undefined;
    projectId: UuidV7;
    workItemId: UuidV7 | null;
    now: Date;
  }): ConversationEntity {
    return new ConversationEntity({
      id: props.id ?? createUuidV7(),
      projectId: props.projectId,
      workItemId: props.workItemId,
      status: "idle",
      createdAt: props.now,
      updatedAt: props.now,
    });
  }

  /**
   * A repo conversation a person opens with their first question: no work
   * item, and the agent's first turn is `queued`.
   */
  static open(props: {
    id?: UuidV7 | undefined;
    projectId: UuidV7;
    now: Date;
  }): ConversationEntity {
    return new ConversationEntity({
      id: props.id ?? createUuidV7(),
      projectId: props.projectId,
      workItemId: null,
      status: "queued",
      createdAt: props.now,
      updatedAt: props.now,
    });
  }

  /**
   * A conversation a pipeline step names by key: no work item, nothing
   * pending until its first Task's person message.
   */
  static keyed(props: {
    id?: UuidV7 | undefined;
    projectId: UuidV7;
    key: string;
    now: Date;
  }): ConversationEntity {
    return new ConversationEntity({
      id: props.id ?? createUuidV7(),
      projectId: props.projectId,
      workItemId: null,
      status: "idle",
      key: props.key,
      createdAt: props.now,
      updatedAt: props.now,
    });
  }

  static rehydrate(props: ConversationEntityProps): ConversationEntity {
    return new ConversationEntity(props);
  }

  /** The agent ended its turn: nothing is pending until a person writes. */
  awaitPerson(now: Date): ConversationEntity {
    return this.withStatus("idle", now);
  }

  /** A person's message: the agent's next turn waits for it (`queued`). */
  acceptPersonMessage(now: Date): ConversationEntity {
    return this.withStatus("queued", now);
  }

  /** The pending messages reached the agent: it has the floor again. */
  deliver(now: Date): ConversationEntity {
    return this.withStatus("working", now);
  }

  /**
   * Its latest Task ended: `idle`, unless a next turn waits (`queued`:
   * messages not yet delivered, which a retry still takes).
   */
  settle(now: Date): ConversationEntity {
    return this.status === "queued" ? this : this.withStatus("idle", now);
  }

  /**
   * A fresh attempt at the owning Task gives the agent the floor again. A
   * conversation whose turn is still `queued` (a chat that failed before its
   * messages were delivered) keeps them pending for the retry.
   */
  reopenForRetry(now: Date): ConversationEntity {
    return this.status === "queued" ? this : this.withStatus("working", now);
  }

  private withStatus(status: ConversationStatus, now: Date) {
    return new ConversationEntity({ ...this.toJSON(), status, updatedAt: now });
  }

  toJSON(): ConversationEntityProps {
    return {
      id: this.id,
      projectId: this.projectId,
      workItemId: this.workItemId,
      status: this.status,
      key: this.key,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}
