import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { CoreValidationError } from "@scarn/core/lib/errors";

/** What declared the group: a step key, a schedule, or a name of its own. */
export type ConcurrencyGroupKind =
  | "step"
  | "schedule"
  | "event_rule"
  | "named"
  | "chat";

/** The value of a Task a group is keyed by: its work item, or the project. */
export type ConcurrencyGroupPer = "workItem" | "project";

/**
 * At most `max` live Tasks hold a place in one instance of the group, and up
 * to `waiting` more wait for one. Null for no limit.
 */
export type ConcurrencyGroupLimit = { max: number; waiting: number } | null;

export type ConcurrencyGroupEntityProps = {
  id: UuidV7;
  projectId: UuidV7;
  kind: ConcurrencyGroupKind;
  name: string;
  per: ConcurrencyGroupPer;
  limit: ConcurrencyGroupLimit;
  /** What the group protects; only named groups have one. */
  description: string | null;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

const validateLimit = (limit: ConcurrencyGroupLimit) => {
  if (limit === null) {
    return;
  }
  if (!Number.isInteger(limit.max) || limit.max < 1) {
    throw new CoreValidationError(
      "Concurrency group max must be an integer of at least 1",
      "CONCURRENCY_GROUP_MAX_INVALID",
    );
  }
  if (!Number.isInteger(limit.waiting) || limit.waiting < 0) {
    throw new CoreValidationError(
      "Concurrency group waiting must be a non-negative integer",
      "CONCURRENCY_GROUP_WAITING_INVALID",
    );
  }
};

/**
 * A project's concurrency group, identified by `(projectId, kind, name)`. A
 * step group is named by the step key, a schedule group by the schedule ID.
 * Deleting is soft and keeps the last limit; a deleted group declared again
 * is restored on the same row.
 */
export class ConcurrencyGroupEntity {
  public readonly id: UuidV7;
  public readonly projectId: UuidV7;
  public readonly kind: ConcurrencyGroupKind;
  public readonly name: string;
  public readonly per: ConcurrencyGroupPer;
  public readonly limit: ConcurrencyGroupLimit;
  public readonly description: string | null;
  public readonly deletedAt: Date | null;
  public readonly createdAt: Date;
  public readonly updatedAt: Date;

  private constructor(props: ConcurrencyGroupEntityProps) {
    if (props.name.length === 0) {
      throw new CoreValidationError(
        "Concurrency group name must not be empty",
        "CONCURRENCY_GROUP_NAME_INVALID",
      );
    }
    validateLimit(props.limit);
    this.id = parseUuidV7(props.id);
    this.projectId = parseUuidV7(props.projectId);
    this.kind = props.kind;
    this.name = props.name;
    this.per = props.per;
    this.limit = props.limit ? { ...props.limit } : null;
    this.description = props.description;
    this.deletedAt = props.deletedAt;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
    Object.freeze(this);
  }

  static create(props: {
    projectId: UuidV7;
    kind: ConcurrencyGroupKind;
    name: string;
    per: ConcurrencyGroupPer;
    limit: ConcurrencyGroupLimit;
    description?: string | null;
    now: Date;
  }): ConcurrencyGroupEntity {
    return new ConcurrencyGroupEntity({
      id: createUuidV7(),
      projectId: props.projectId,
      kind: props.kind,
      name: props.name,
      per: props.per,
      limit: props.limit,
      description: props.description ?? null,
      deletedAt: null,
      createdAt: props.now,
      updatedAt: props.now,
    });
  }

  static rehydrate(props: ConcurrencyGroupEntityProps): ConcurrencyGroupEntity {
    return new ConcurrencyGroupEntity(props);
  }

  get isDeleted(): boolean {
    return this.deletedAt !== null;
  }

  toJSON(): ConcurrencyGroupEntityProps {
    return {
      id: this.id,
      projectId: this.projectId,
      kind: this.kind,
      name: this.name,
      per: this.per,
      limit: this.limit ? { ...this.limit } : null,
      description: this.description,
      deletedAt: this.deletedAt,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }
}
