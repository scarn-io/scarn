import { and, desc, eq, type SQL } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { secrets } from "@scarn/core/lib/db/schema";
import { isUniqueViolation } from "@scarn/core/lib/db/unique-violation";
import {
  readRowsSkippingUnreadable,
  type StoredReadResult,
} from "@scarn/core/lib/db/stored-json";
import {
  CoreError,
  InvariantViolationError,
  PersistenceError,
} from "@scarn/core/lib/errors";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { noopLogger, type Logger } from "@scarn/observability/logging";
import type {
  ListSecretsByOwnerOptions,
  SecretRepo,
} from "../application/secret-repo";
import {
  CURRENT_SECRET_SCHEMA_VERSION,
  readStoredSecretMetadata,
} from "../contracts/secret-metadata-stored";
import { SecretEntity } from "../domain/secret-entity";
import type { SecretOwner } from "../domain/secret-owner";

type SecretRow = typeof secrets.$inferSelect;

const ownerCondition = (owner: SecretOwner): SQL => {
  switch (owner.type) {
    case "user":
      return eq(secrets.ownerUserId, owner.userId);
    case "project":
      return eq(secrets.ownerProjectId, owner.projectId);
  }
};

const ownerColumns = (owner: SecretOwner) => {
  switch (owner.type) {
    case "user":
      return { ownerUserId: owner.userId, ownerProjectId: null };
    case "project":
      return { ownerUserId: null, ownerProjectId: owner.projectId };
  }
};

const rowOwner = (row: {
  id: string;
  ownerUserId: string | null;
  ownerProjectId: string | null;
}): SecretOwner => {
  if (row.ownerUserId !== null) {
    return { type: "user", userId: parseUuidV7(row.ownerUserId) };
  }
  if (row.ownerProjectId !== null) {
    return { type: "project", projectId: parseUuidV7(row.ownerProjectId) };
  }
  throw new InvariantViolationError(`Secret ${row.id} has no owner`);
};

const toRow = (entity: SecretEntity): typeof secrets.$inferInsert => {
  const row = entity.toJSON();
  return {
    id: row.id,
    ...ownerColumns(row.owner),
    kind: row.kind,
    valueKind: row.valueKind,
    name: row.name,
    metadataJson: row.metadataJson,
    schemaVersion: CURRENT_SECRET_SCHEMA_VERSION,
    ciphertext: row.encryptedValue.ciphertext,
    iv: row.encryptedValue.iv,
    authTag: row.encryptedValue.authTag,
    keyVersion: row.encryptedValue.keyVersion,
    lastFour: row.lastFour,
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    updatedByUserId: row.updatedByUserId ?? null,
    sendToWorkers: row.sendToWorkers ?? false,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
};

/**
 * Reads a row through the stored metadata reader. A row whose metadata,
 * owner, expiry or other columns don't fit its kind is unreadable.
 */
export const readSecretRow = (
  row: SecretRow,
): StoredReadResult<SecretEntity> => {
  const metadata = readStoredSecretMetadata(row.schemaVersion, row);
  if (!metadata.success) {
    return metadata;
  }
  try {
    return {
      success: true,
      value: SecretEntity.fromStored({
        ...metadata.value,
        id: parseUuidV7(row.id),
        owner: rowOwner(row),
        valueKind: row.valueKind,
        name: row.name,
        encryptedValue: {
          ciphertext: Buffer.from(row.ciphertext),
          iv: Buffer.from(row.iv),
          authTag: Buffer.from(row.authTag),
          keyVersion: row.keyVersion,
        },
        lastFour: row.lastFour,
        expiresAt: row.expiresAt,
        lastUsedAt: row.lastUsedAt,
        updatedByUserId:
          row.updatedByUserId === null
            ? null
            : parseUuidV7(row.updatedByUserId),
        sendToWorkers: row.sendToWorkers,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      }),
    };
  } catch (error: unknown) {
    if (error instanceof CoreError) {
      return { success: false, reason: error.message };
    }
    throw error;
  }
};

/** A row that does not read is a persistence fault: this code wrote it. */
export const secretFromRow = (row: SecretRow): SecretEntity => {
  const read = readSecretRow(row);
  if (!read.success) {
    throw new PersistenceError(
      `secret ${row.id} is unreadable: ${read.reason}`,
      "SECRET_ROW_UNREADABLE",
    );
  }
  return read.value;
};

/** The log fields that identify a skipped row. Never the metadata itself. */
const describeRow = (row: SecretRow) => ({
  table: "secrets",
  secretId: row.id,
  kind: row.kind,
  ownerUserId: row.ownerUserId,
  ownerProjectId: row.ownerProjectId,
});

const secretNameTakenMessage = (entity: SecretEntity): string => {
  if (entity.owner.type === "project") {
    return "This project already has a secret with that name.";
  }
  return entity.kind === "user_secret"
    ? "You already have a secret with that name."
    : "You already have a key of this kind with that name.";
};

const secretNameTakenError = (entity: SecretEntity) =>
  new CoreError({
    code: "SECRET_NAME_TAKEN",
    message: secretNameTakenMessage(entity),
    status: 409,
  });

/**
 * Single-row reads throw `SECRET_ROW_UNREADABLE` on a row that doesn't read;
 * `listByOwner` logs it at `error` with the secret id and leaves it out, so
 * one bad row doesn't hide the owner's other keys.
 */
export class DrizzleSecretRepo implements SecretRepo {
  constructor(private readonly logger: Logger = noopLogger) {}

  async save(
    entity: SecretEntity,
    dbExecutor?: DbExecutor,
  ): Promise<SecretEntity> {
    const db = dbExecutor ?? getDb();
    const values = toRow(entity);
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { id, createdAt, ...updatable } = values;
    try {
      const [row] = await db
        .insert(secrets)
        .values(values)
        .onConflictDoUpdate({ target: secrets.id, set: updatable })
        .returning();
      if (!row) {
        throw new Error("Failed to save secret");
      }
      return secretFromRow(row);
    } catch (error) {
      if (isUniqueViolation(error as Error)) {
        throw secretNameTakenError(entity);
      }
      throw error;
    }
  }

  async findByIdForOwner(
    id: UuidV7,
    owner: SecretOwner,
    dbExecutor?: DbExecutor,
  ): Promise<SecretEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(secrets)
      .where(and(eq(secrets.id, id), ownerCondition(owner)))
      .limit(1);
    return row ? secretFromRow(row) : null;
  }

  async listByOwner(
    owner: SecretOwner,
    options?: ListSecretsByOwnerOptions,
    dbExecutor?: DbExecutor,
  ): Promise<SecretEntity[]> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(secrets)
      .where(
        and(
          ownerCondition(owner),
          options?.kind ? eq(secrets.kind, options.kind) : undefined,
        ),
      )
      .orderBy(desc(secrets.createdAt), desc(secrets.id));
    return readRowsSkippingUnreadable(
      rows,
      readSecretRow,
      this.logger,
      describeRow,
    );
  }

  async delete(
    id: UuidV7,
    owner: SecretOwner,
    dbExecutor?: DbExecutor,
  ): Promise<boolean> {
    const db = dbExecutor ?? getDb();
    const deleted = await db
      .delete(secrets)
      .where(and(eq(secrets.id, id), ownerCondition(owner)))
      .returning({ id: secrets.id });
    return deleted.length > 0;
  }
}
