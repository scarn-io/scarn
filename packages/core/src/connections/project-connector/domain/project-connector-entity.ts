import { createHash } from "node:crypto";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import { canonicalJson } from "@scarn/core/lib/canonical-json";
import {
  CURRENT_PROJECT_CONNECTOR_SCHEMA_VERSION,
  type StoredProjectConnectorDefinition,
} from "../contracts/project-connector-definition-stored";

export type ProjectConnectorDefinitionDocument =
  StoredProjectConnectorDefinition;

export type ProjectConnectorEntityProps = {
  id: UuidV7;
  projectId: UuidV7;
  connectorId: string;
  definition: ProjectConnectorDefinitionDocument;
  contentHash: string;
  pushedAt: Date;
  pushedByUserId: UuidV7;
  orphanedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * sha256 of the canonical JSON of the definition and the current schema
 * version. Object key order is ignored; array order is significant.
 */
export const hashProjectConnectorDefinition = (
  definition: ProjectConnectorDefinitionDocument,
): string =>
  createHash("sha256")
    .update(
      canonicalJson({
        schemaVersion: CURRENT_PROJECT_CONNECTOR_SCHEMA_VERSION,
        definition,
      }),
    )
    .digest("hex");

/**
 * A connector a project's builder files define, as the last push that
 * contained it sent it (ADR 0041). One per connector id per project. When a
 * push no longer contains it, it is kept, orphaned, so a connection to it
 * doesn't break; a later push that contains it again brings it back.
 */
export class ProjectConnectorEntity {
  public readonly id: UuidV7;
  public readonly projectId: UuidV7;
  public readonly connectorId: string;
  public readonly definition: ProjectConnectorDefinitionDocument;
  public readonly contentHash: string;
  public readonly pushedAt: Date;
  public readonly pushedByUserId: UuidV7;
  public readonly orphanedAt: Date | null;
  public readonly createdAt: Date;
  public readonly updatedAt: Date;

  private constructor(props: ProjectConnectorEntityProps) {
    this.id = parseUuidV7(props.id);
    this.projectId = parseUuidV7(props.projectId);
    this.connectorId = props.connectorId;
    this.definition = props.definition;
    this.contentHash = props.contentHash;
    this.pushedAt = props.pushedAt;
    this.pushedByUserId = parseUuidV7(props.pushedByUserId);
    this.orphanedAt = props.orphanedAt;
    this.createdAt = props.createdAt;
    this.updatedAt = props.updatedAt;
    Object.freeze(this);
  }

  /** A connector first pushed now; `definition` has passed the push checks. */
  static create(props: {
    projectId: UuidV7;
    definition: ProjectConnectorDefinitionDocument;
    pushedByUserId: UuidV7;
    now: Date;
  }): ProjectConnectorEntity {
    return new ProjectConnectorEntity({
      id: createUuidV7(),
      projectId: props.projectId,
      connectorId: props.definition.id,
      definition: props.definition,
      contentHash: hashProjectConnectorDefinition(props.definition),
      pushedAt: props.now,
      pushedByUserId: props.pushedByUserId,
      orphanedAt: null,
      createdAt: props.now,
      updatedAt: props.now,
    });
  }

  /** Rebuilds a stored connector whose definition was already read through the stored schemas. */
  static rehydrate(props: ProjectConnectorEntityProps): ProjectConnectorEntity {
    return new ProjectConnectorEntity(props);
  }

  private props(): ProjectConnectorEntityProps {
    return {
      id: this.id,
      projectId: this.projectId,
      connectorId: this.connectorId,
      definition: this.definition,
      contentHash: this.contentHash,
      pushedAt: this.pushedAt,
      pushedByUserId: this.pushedByUserId,
      orphanedAt: this.orphanedAt,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }

  get isOrphaned(): boolean {
    return this.orphanedAt !== null;
  }

  /** Whether `definition` differs from the stored one. */
  differsFrom(definition: ProjectConnectorDefinitionDocument): boolean {
    return hashProjectConnectorDefinition(definition) !== this.contentHash;
  }

  /**
   * The connector as a push that contains it leaves it: a changed definition
   * is stored as pushed by `pushedByUserId` at `now`; an unchanged one keeps
   * its push. Either way it is no longer orphaned.
   */
  pushedAgain(props: {
    definition: ProjectConnectorDefinitionDocument;
    pushedByUserId: UuidV7;
    now: Date;
  }): ProjectConnectorEntity {
    if (!this.differsFrom(props.definition)) {
      return this.isOrphaned
        ? new ProjectConnectorEntity({
            ...this.props(),
            orphanedAt: null,
            updatedAt: props.now,
          })
        : this;
    }
    return new ProjectConnectorEntity({
      ...this.props(),
      definition: props.definition,
      contentHash: hashProjectConnectorDefinition(props.definition),
      pushedAt: props.now,
      pushedByUserId: props.pushedByUserId,
      orphanedAt: null,
      updatedAt: props.now,
    });
  }
}
