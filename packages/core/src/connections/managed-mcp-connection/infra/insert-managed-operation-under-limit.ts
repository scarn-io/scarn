import { count, eq, sql } from "drizzle-orm";
import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import { managedMcpOperations } from "@scarn/core/lib/db/schema";
import {
  MANAGED_LAUNCH_MAX_OPEN_OPERATIONS,
  type ManagedOperation,
} from "../domain/managed-launch-connection-entity";

/**
 * One `INSERT ... SELECT ... WHERE (count) < limit` statement. The caller
 * must already hold the launch row lock in a previous statement, so this
 * statement's snapshot includes every operation committed by an earlier
 * lock holder.
 */
export const insertManagedOperationUnderLimit = async (
  operation: ManagedOperation,
  tx: DbTransaction,
): Promise<boolean> => {
  const open = tx
    .select({ value: count() })
    .from(managedMcpOperations)
    .where(
      eq(managedMcpOperations.launchConnectionId, operation.launchConnectionId),
    );
  const row = sql.join(
    [
      sql`${sql.param(operation.id, managedMcpOperations.id)}::uuid`,
      sql`${sql.param(operation.launchConnectionId, managedMcpOperations.launchConnectionId)}::uuid`,
      sql`${sql.param(operation.startedAt, managedMcpOperations.startedAt)}::timestamptz`,
      sql`${sql.param(operation.deadlineAt, managedMcpOperations.deadlineAt)}::timestamptz`,
    ],
    sql`, `,
  );
  const inserted = await tx
    .insert(managedMcpOperations)
    .select(
      sql`select ${row} where ${open} < ${MANAGED_LAUNCH_MAX_OPEN_OPERATIONS}`,
    )
    .returning({ id: managedMcpOperations.id });
  return inserted.length === 1;
};
