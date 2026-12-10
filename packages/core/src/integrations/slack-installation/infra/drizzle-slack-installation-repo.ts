import { eq, inArray, lt } from "drizzle-orm";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  slackInstallations,
  slackInstallStateNonces,
} from "@scarn/core/lib/db/schema";
import type {
  SlackInstallationRepo,
  SlackInstallStateNonceStore,
} from "../application/slack-installation-repo";
import {
  SlackInstallationEntity,
  type SlackInstallationCredential,
} from "../domain/slack-installation-entity";

type Row = typeof slackInstallations.$inferSelect;

const credentialFromRow = (row: Row): SlackInstallationCredential =>
  row.status === "active" &&
  row.botTokenCiphertext &&
  row.botTokenIv &&
  row.botTokenAuthTag &&
  row.botTokenKeyVersion !== null
    ? {
        status: "active",
        botToken: {
          ciphertext: row.botTokenCiphertext,
          iv: row.botTokenIv,
          authTag: row.botTokenAuthTag,
          keyVersion: row.botTokenKeyVersion,
        },
      }
    : { status: "revoked" };

const toEntity = (row: Row): SlackInstallationEntity =>
  SlackInstallationEntity.rehydrate({
    id: parseUuidV7(row.id),
    teamId: row.teamId,
    teamName: row.teamName,
    botUserId: row.botUserId,
    appId: row.appId,
    scopes: row.scopes,
    credentialVersion: row.credentialVersion,
    credential: credentialFromRow(row),
    installedByUserId: row.installedByUserId
      ? parseUuidV7(row.installedByUserId)
      : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });

const writableColumns = (installation: SlackInstallationEntity) => {
  const token =
    installation.credential.status === "active"
      ? installation.credential.botToken
      : null;
  return {
    teamName: installation.teamName,
    botUserId: installation.botUserId,
    appId: installation.appId,
    scopes: [...installation.scopes],
    botTokenCiphertext: token?.ciphertext ?? null,
    botTokenIv: token?.iv ?? null,
    botTokenAuthTag: token?.authTag ?? null,
    botTokenKeyVersion: token?.keyVersion ?? null,
    credentialVersion: installation.credentialVersion,
    installedByUserId: installation.installedByUserId,
    status: installation.status,
  };
};

export class DrizzleSlackInstallationRepo implements SlackInstallationRepo {
  async create(
    installation: SlackInstallationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .insert(slackInstallations)
      .values({
        id: installation.id,
        teamId: installation.teamId,
        ...writableColumns(installation),
      })
      .returning();
    if (!row) {
      throw new Error("Failed to create Slack installation");
    }
    return toEntity(row);
  }

  async save(
    installation: SlackInstallationEntity,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .update(slackInstallations)
      .set({ ...writableColumns(installation), updatedAt: new Date() })
      .where(eq(slackInstallations.id, installation.id))
      .returning();
    if (!row) {
      throw new Error("Failed to update Slack installation");
    }
    return toEntity(row);
  }

  async findById(
    id: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(slackInstallations)
      .where(eq(slackInstallations.id, id))
      .limit(1);
    return row ? toEntity(row) : null;
  }

  async findByIds(
    ids: readonly UuidV7[],
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity[]> {
    if (ids.length === 0) {
      return [];
    }
    const db = dbExecutor ?? getDb();
    const rows = await db
      .select()
      .from(slackInstallations)
      .where(inArray(slackInstallations.id, [...ids]));
    return rows.map(toEntity);
  }

  async findByTeamId(
    teamId: string,
    dbExecutor?: DbExecutor,
  ): Promise<SlackInstallationEntity | null> {
    const db = dbExecutor ?? getDb();
    const [row] = await db
      .select()
      .from(slackInstallations)
      .where(eq(slackInstallations.teamId, teamId))
      .limit(1);
    return row ? toEntity(row) : null;
  }

  async findByTeamIdForUpdate(
    teamId: string,
    dbExecutor: DbExecutor,
  ): Promise<SlackInstallationEntity | null> {
    const [row] = await dbExecutor
      .select()
      .from(slackInstallations)
      .where(eq(slackInstallations.teamId, teamId))
      .limit(1)
      .for("update");
    return row ? toEntity(row) : null;
  }

  async delete(id: UuidV7, dbExecutor?: DbExecutor): Promise<void> {
    const db = dbExecutor ?? getDb();
    await db.delete(slackInstallations).where(eq(slackInstallations.id, id));
  }
}

export class DrizzleSlackInstallStateNonceStore implements SlackInstallStateNonceStore {
  async consume(
    nonce: string,
    expiresAt: Date,
    dbExecutor?: DbExecutor,
  ): Promise<boolean> {
    const db = dbExecutor ?? getDb();
    const rows = await db
      .insert(slackInstallStateNonces)
      .values({ nonce, expiresAt })
      .onConflictDoNothing()
      .returning({ nonce: slackInstallStateNonces.nonce });
    return rows.length === 1;
  }

  async deleteExpired(
    before: Date,
    limit: number,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    if (limit <= 0) return 0;
    const db = dbExecutor ?? getDb();
    const batch = db
      .select({ nonce: slackInstallStateNonces.nonce })
      .from(slackInstallStateNonces)
      .where(lt(slackInstallStateNonces.expiresAt, before))
      .limit(limit);
    const deleted = await db
      .delete(slackInstallStateNonces)
      .where(inArray(slackInstallStateNonces.nonce, batch))
      .returning({ nonce: slackInstallStateNonces.nonce });
    return deleted.length;
  }
}
