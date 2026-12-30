import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { InboundEventStatus } from "../contracts/inbound-event";
import type {
  ProjectDelivery,
  ProjectDeliveryQuery,
} from "../contracts/project-delivery-contracts";

export type ProjectDeliveryScope = {
  github: { installationId: string; repoIds: number[] }[];
  slack: { teamId: string }[];
};

/** Stored transport data; only a source adapter interprets payloadJson. */
export type StoredInboundEvent = {
  id: UuidV7;
  source: string;
  externalId: string;
  type: string;
  schemaVersion: number;
  payloadJson: unknown;
  status: InboundEventStatus;
  reason: string | null;
  receivedAt: Date;
  processedAt: Date | null;
};

export type InboundEventDispatch = {
  projectId: UuidV7;
  automationId: UuidV7 | null;
  ruleKey: string | null;
  outcome: "started" | "held" | "skipped" | "failed";
  reason: string | null;
  taskId: UuidV7 | null;
  pipelineRunId: UuidV7 | null;
  turnId?: UuidV7 | null;
};

export type InboundEventCompletion = {
  status: "processed" | "failed";
  reason: string | null;
  payload?: { schemaVersion: number; payloadJson: unknown };
};

/**
 * Source-neutral storage. Claim and finish share the event-lock transaction.
 * Dispatch effects and append commit independently while that lock is held.
 * Claims must exclude competing processors but permit dispatch FK KEY SHARE
 * locks (FOR NO KEY UPDATE). Only explicitly retryable failed decisions may be
 * replaced, after their effects have rolled back.
 */
export type InboundEventRepo = {
  listProjectDeliveries(
    projectId: UuidV7,
    scope: ProjectDeliveryScope,
    query: ProjectDeliveryQuery,
    db?: DbExecutor,
  ): Promise<{ items: ProjectDelivery[]; nextOffset: number | null }>;
  insertIfNew(event: StoredInboundEvent, db?: DbExecutor): Promise<boolean>;
  claimReceived(
    id: UuidV7,
    db: DbExecutor,
    source?: string,
  ): Promise<StoredInboundEvent | null>;
  finish(
    id: UuidV7,
    completion: InboundEventCompletion,
    processedAt: Date,
    db: DbExecutor,
  ): Promise<void>;
  listDispatches(id: UuidV7, db: DbExecutor): Promise<InboundEventDispatch[]>;
  /** Of `projectIds`, those a `source` delivery has started a run for. */
  listProjectIdsWithStartedDispatch(
    source: string,
    projectIds: UuidV7[],
    db?: DbExecutor,
  ): Promise<Set<string>>;
  appendDispatch(
    id: UuidV7,
    dispatch: InboundEventDispatch,
    createdAt: Date,
    db: DbExecutor,
  ): Promise<void>;
  replaceFailedDispatch?(
    id: UuidV7,
    dispatch: InboundEventDispatch,
    db: DbExecutor,
  ): Promise<void>;
  listStaleReceivedIds(
    before: Date,
    limit: number,
    db?: DbExecutor,
    source?: string,
  ): Promise<UuidV7[]>;
  deleteReceivedBefore(
    before: Date,
    limit: number,
    db?: DbExecutor,
    source?: string,
  ): Promise<number>;
};
