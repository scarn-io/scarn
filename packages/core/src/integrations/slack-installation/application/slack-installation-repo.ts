import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { SlackInstallationEntity } from "../domain/slack-installation-entity";

export type SlackInstallationRepo = {
  /** Inserts a new installation; a second one for the same `teamId` is a unique violation. */
  create(
    installation: SlackInstallationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity>;
  save(
    installation: SlackInstallationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity>;
  findById(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity | null>;
  findByIds(
    ids: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity[]>;
  findByTeamId(
    teamId: string,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity | null>;
  /** Locks the row (`for update`) when called in a transaction. */
  findByTeamIdForUpdate(
    teamId: string,
    dbExecutor: DbExecutor,
  ): Promise<SlackInstallationEntity | null>;
  /** Deletes the row; fails while a project integration still points at it. */
  delete(id: UuidV7, dbExecutor?: DbExecutor): Promise<void>;
};

/** Records that a signed install `state` was used, so it is used once. */
export type SlackInstallStateNonceStore = {
  /** True the first time `nonce` is consumed; false on a replay. */
  consume(
    nonce: string,
    expiresAt: Date,
    dbExecutor?: DbExecutor,
  ): Promise<boolean>;
  /** Deletes up to `limit` nonces that expired before `before`; returns how many. */
  deleteExpired(
    before: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<number>;
};
