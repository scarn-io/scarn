import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { SetupEntity, SetupKey } from "../domain/setup-entity";
import type { SetupDefinitionKind } from "../contracts/setup-terms";

export type SetupKeyRef = {
  definitionKind: SetupDefinitionKind;
  key: string;
};

/** A key a live-owned setup holds, with that setup. */
export type SetupKeyOwner = SetupKeyRef & { setup: SetupEntity };

/** Persistence for setups and the keys they own (`setups`, `setup_keys`). */
export interface SetupRepo {
  /** Inserts a new setup; fails on the live-key unique index if `key` is taken. */
  insert(setup: SetupEntity, dbExecutor?: DbExecutor): Promise<SetupEntity>;
  /** Writes the setup's mutable fields (state, options, archive, …). */
  update(setup: SetupEntity, dbExecutor?: DbExecutor): Promise<SetupEntity>;
  findById(
    projectId: UuidV7,
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity | null>;
  /** The live (not archived) setup with base key `key`. */
  findLiveByKey(
    projectId: UuidV7,
    key: string,
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity | null>;
  /** The live setup the builder session `conversationId` saved. */
  findLiveByConversationId(
    projectId: UuidV7,
    conversationId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity | null>;
  /** Live setups, by key; an unreadable row is logged and left out. */
  listLive(projectId: UuidV7, dbExecutor?: DbExecutor): Promise<SetupEntity[]>;
  /** The project's setups with these ids, archived or not; an unreadable row is logged and left out. */
  listByIds(
    projectId: UuidV7,
    ids: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<SetupEntity[]>;
  /** Records keys the setup now owns; a key it owned before is owned again. */
  addKeys(
    setup: SetupEntity,
    keys: readonly SetupKeyRef[],
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<void>;
  /** Every key the setup owns or owned, oldest first. */
  listKeys(setupId: UuidV7, dbExecutor?: DbExecutor): Promise<SetupKey[]>;
  /**
   * Which setups own `keys` in the project now (`owned_until` null). Keys
   * no setup owns are left out, so a missing key is git-owned or free.
   */
  findLiveOwnersOfKeys(
    projectId: UuidV7,
    keys: readonly SetupKeyRef[],
    dbExecutor?: DbExecutor,
  ): Promise<SetupKeyOwner[]>;
  /** Ends a setup's ownership of a key, when a push takes it over. */
  markKeyTakenOver(
    setupId: UuidV7,
    key: SetupKeyRef,
    now: Date,
    dbExecutor?: DbExecutor,
  ): Promise<void>;
}
