import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type {
  ConcurrencyGroupEntity,
  ConcurrencyGroupKind,
} from "../domain/concurrency-group-entity";

/** A group with how many of its Tasks hold a place and wait, across every scope. */
export type ConcurrencyGroupWithCounts = {
  group: ConcurrencyGroupEntity;
  liveTasks: number;
  waitingTasks: number;
};

/**
 * What refers to a named group by key: active step versions, live schedule
 * rules and chat config sources (`project` for the project's chat defaults).
 */
export type ConcurrencyGroupReferences = {
  stepKeys: string[];
  scheduleIds: UuidV7[];
  eventRuleIds: UuidV7[];
  chatConfigs: string[];
};

export const noConcurrencyGroupReferences = (): ConcurrencyGroupReferences => ({
  stepKeys: [],
  scheduleIds: [],
  eventRuleIds: [],
  chatConfigs: [],
});

export const hasConcurrencyGroupReferences = (
  references: ConcurrencyGroupReferences,
): boolean =>
  references.stepKeys.length > 0 ||
  references.scheduleIds.length > 0 ||
  references.eventRuleIds.length > 0 ||
  references.chatConfigs.length > 0;

export type ConcurrencyGroupRepo = {
  /**
   * Writes `group`'s `per` and limit to the project's group of the same kind
   * and name, restoring it when deleted, or inserts `group` when there is
   * none. Returns the stored row, whose ID is the existing row's.
   */
  upsert(
    group: ConcurrencyGroupEntity,
    dbExecutor: DbExecutor,
  ): Promise<ConcurrencyGroupEntity>;
  /**
   * Locks the project's group of `candidate`'s kind and name for the
   * caller's transaction, inserting `candidate` first when there is none.
   * An existing row is returned as stored.
   */
  lockOrCreate(
    candidate: ConcurrencyGroupEntity,
    dbExecutor: DbExecutor,
  ): Promise<ConcurrencyGroupEntity>;
  /**
   * The project's group of `candidate`'s kind and name as stored, deleted
   * or not, inserting `candidate` first when there is none. Takes a key
   * share lock: Tasks arriving in parallel don't wait on each other, but a
   * publish holding the row (`lockOrCreate`) can't change its `per` under a
   * Task that read the old one.
   */
  findOrCreate(
    candidate: ConcurrencyGroupEntity,
    dbExecutor: DbExecutor,
  ): Promise<ConcurrencyGroupEntity>;
  /** How many Tasks that haven't ended are in the group, in any scope. */
  countLiveMembers(groupId: UuidV7, dbExecutor: DbExecutor): Promise<number>;
  /** Marks the group deleted, keeping its limit. A missing or deleted group is left alone. */
  softDelete(
    group: {
      projectId: UuidV7;
      kind: ConcurrencyGroupKind;
      name: string;
    },
    now: Date,
    dbExecutor: DbExecutor,
  ): Promise<void>;
  /** The project's group of `kind` named `name`, deleted or not. */
  findByName(
    group: { projectId: UuidV7; kind: ConcurrencyGroupKind; name: string },
    dbExecutor?: DbExecutor,
  ): Promise<ConcurrencyGroupEntity | null>;
  /**
   * The project's groups that aren't deleted, of `kind` when given and
   * named `name` when given, by kind and name.
   */
  listLiveWithCounts(
    filter: { projectId: UuidV7; kind?: ConcurrencyGroupKind; name?: string },
    dbExecutor?: DbExecutor,
  ): Promise<ConcurrencyGroupWithCounts[]>;
  /**
   * The project's named groups among `names`, deleted or not, by name,
   * with a key share lock (as `findOrCreate`): Tasks and publishes reading
   * them don't wait on each other, but a delete (`lockOrCreate` first) and
   * a publish that references the group take turns.
   */
  findNamedForShare(
    group: { projectId: UuidV7; names: readonly string[] },
    dbExecutor: DbExecutor,
  ): Promise<ConcurrencyGroupEntity[]>;
  /**
   * The active step versions, live schedule rules and chat config sources
   * that refer to the project's named group `name`. A live schedule is one
   * not removed, whether or not its automation is enabled.
   */
  listReferences(
    group: { projectId: UuidV7; name: string },
    dbExecutor?: DbExecutor,
  ): Promise<ConcurrencyGroupReferences>;
  /**
   * `listReferences` for every named group key of the project at once, by
   * key; a key nothing refers to has no entry. Three queries in all.
   */
  listReferencesByName(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<Map<string, ConcurrencyGroupReferences>>;
  /** The groups with these IDs, deleted or not. */
  loadMany(
    ids: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<ConcurrencyGroupEntity[]>;
};
