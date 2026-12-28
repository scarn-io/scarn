import { and, desc, eq, lt } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { machines, secretDeliveries } from "@scarn/core/lib/db/schema";
import type { SecretDeliveryRepo } from "../application/secret-delivery-repo";
import type {
  LastSecretDelivery,
  SecretDelivery,
} from "../domain/secret-delivery";

export class DrizzleSecretDeliveryRepo implements SecretDeliveryRepo {
  async record(
    deliveries: readonly SecretDelivery[],
    dbExecutor?: DbExecutor,
  ): Promise<void> {
    if (deliveries.length === 0) return;
    await (dbExecutor ?? getDb()).insert(secretDeliveries).values(
      deliveries.map((delivery) => ({
        id: delivery.id,
        projectId: delivery.projectId,
        secretId: delivery.secretId,
        secretName: delivery.secretName,
        taskRunId: delivery.taskRunId,
        userId: delivery.userId,
        machineId: delivery.machineId,
        deliveredAt: delivery.deliveredAt,
      })),
    );
  }

  async lastPerSecret(
    projectId: UuidV7,
    dbExecutor?: DbExecutor,
  ): Promise<Map<UuidV7, LastSecretDelivery>> {
    const rows = await (dbExecutor ?? getDb())
      .selectDistinctOn([secretDeliveries.secretId], {
        secretId: secretDeliveries.secretId,
        deliveredAt: secretDeliveries.deliveredAt,
        userId: secretDeliveries.userId,
        machineId: secretDeliveries.machineId,
        machineName: machines.name,
      })
      .from(secretDeliveries)
      .leftJoin(
        machines,
        and(
          eq(machines.userId, secretDeliveries.userId),
          eq(machines.machineId, secretDeliveries.machineId),
        ),
      )
      .where(eq(secretDeliveries.projectId, projectId))
      .orderBy(
        secretDeliveries.secretId,
        desc(secretDeliveries.deliveredAt),
        desc(secretDeliveries.id),
      );
    return new Map(
      rows.map((row) => {
        const secretId = parseUuidV7(row.secretId);
        return [
          secretId,
          {
            secretId,
            deliveredAt: row.deliveredAt,
            userId: parseUuidV7(row.userId),
            machineId: row.machineId,
            machineName: row.machineName,
          },
        ];
      }),
    );
  }

  async deleteOlderThan(
    cutoff: Date,
    dbExecutor?: DbExecutor,
  ): Promise<number> {
    const deleted = await (dbExecutor ?? getDb())
      .delete(secretDeliveries)
      .where(lt(secretDeliveries.deliveredAt, cutoff))
      .returning({ id: secretDeliveries.id });
    return deleted.length;
  }
}
