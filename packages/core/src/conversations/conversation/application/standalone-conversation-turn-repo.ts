import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type {
  ConcurrencyGroupKey,
  TaskMembership,
} from "@scarn/core/tasks/task/application/task-repo";

export type StandaloneConversationTurn = {
  id: UuidV7;
  projectId: UuidV7;
  conversationId: UuidV7;
  stepDefinitionId: UuidV7;
  startedByAutomationId: UuidV7 | null;
  startedByEventRuleId: UuidV7;
  concurrencyMax: number;
  concurrencyWaiting: number;
  /** The event rule's admission scope: its resolved `concurrency.key`, or `''`. */
  admissionScope: string;
  concurrencyGroupKeys: string[];
  inputJson: AnyJsonValue | null;
  state: "pending" | "started" | "cancelled" | "skipped";
  taskId: UuidV7 | null;
  reason: string | null;
  createdAt: Date;
  updatedAt: Date;
};

export type NewStandaloneConversationTurn = Omit<
  StandaloneConversationTurn,
  "state" | "taskId" | "reason" | "updatedAt"
>;

export type HeldConversationTurn =
  | { kind: "standalone"; turnId: UuidV7; createdAt: Date }
  | {
      kind: "pipeline";
      visitId: UuidV7;
      pipelineRunId: UuidV7;
      createdAt: Date;
    };

export type StandaloneConversationTurnOutcome =
  | { state: "started"; taskId: UuidV7 }
  | { state: "cancelled" }
  | { state: "skipped"; reason: string };

/**
 * Durable intent storage only, not admission or dispatch. Mutations and mixed
 * queue reads require the caller to lock the keyed conversation first, in the
 * same transaction. Reservations additionally require the sorted group locks.
 * A pending intent consumes no Task and owns no agent turn.
 */
export type StandaloneConversationTurnRepo = {
  isLiveOwner(
    owner: { projectId: UuidV7; automationId: UuidV7; eventRuleId: UuidV7 },
    tx: DbExecutor,
  ): Promise<boolean>;
  reserve(
    turnId: UuidV7,
    memberships: readonly TaskMembership[],
    holding: boolean,
    tx: DbExecutor,
  ): Promise<void>;
  releaseReservations(turnId: UuidV7, tx: DbExecutor): Promise<void>;
  countReservations(
    group: ConcurrencyGroupKey,
    tx: DbExecutor,
    excluding?: UuidV7,
  ): Promise<{ holding: number; waiting: number }>;
  create(
    turn: NewStandaloneConversationTurn,
    tx: DbExecutor,
  ): Promise<StandaloneConversationTurn>;
  load(id: UuidV7, tx: DbExecutor): Promise<StandaloneConversationTurn | null>;
  /** Both sources in (createdAt, UUID) order, including ties across sources. */
  listHeld(
    conversationId: UuidV7,
    tx: DbExecutor,
  ): Promise<HeldConversationTurn[]>;
  /** Compare-and-set from pending; false means already resolved or absent. */
  finish(
    id: UuidV7,
    outcome: StandaloneConversationTurnOutcome,
    now: Date,
    tx: DbExecutor,
  ): Promise<boolean>;
};
