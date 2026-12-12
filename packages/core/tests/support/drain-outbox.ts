import type { UuidV7 } from "@/common/contracts/uuid-v7";
import type { AppContext } from "@/lib/di";
import type { OutboxDispatchResult } from "@/lib/outbox/dispatch-outbox";
import { getDb } from "@/lib/db";
import { outboxMessages } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

/**
 * Sends everything due in the outbox, the way the sweep would, so
 * integration tests don't depend on background kicks (decision 15).
 *
 * Dispatches with the app context's own registry and clock until a pass
 * claims and recovers nothing, and returns the summed counts. Only messages
 * due at the context's current time go out; a test that wants a retry sent
 * advances its fake clock past `next_attempt_at` and drains again.
 *
 * Integration tests share one database, so a context whose registry holds
 * a real topic can pick up another test's messages. Pass `ids` to drain only
 * this test's messages, or give the test its own topic.
 */
export const drainOutbox = async (
  appContext: Pick<AppContext, "outbox">,
  options: {
    ids?: readonly UuidV7[];
    projectId?: UuidV7;
    maxPasses?: number;
  } = {},
): Promise<OutboxDispatchResult> => {
  const maxPasses = options.maxPasses ?? 20;
  const total: OutboxDispatchResult = {
    claimed: 0,
    sent: 0,
    retrying: 0,
    failed: 0,
    cancelled: 0,
    lost: 0,
    recovered: 0,
    unreadable: 0,
  };
  for (let pass = 0; pass < maxPasses; pass += 1) {
    const ids =
      options.ids ??
      (options.projectId
        ? (
            await getDb()
              .select({ id: outboxMessages.id })
              .from(outboxMessages)
              .where(eq(outboxMessages.projectId, options.projectId))
          ).map((row) => row.id as UuidV7)
        : undefined);
    const result = await appContext.outbox.dispatch({
      ids,
      limit: 100,
      budgetMs: 60_000,
    });
    for (const key of Object.keys(total) as (keyof OutboxDispatchResult)[]) {
      total[key] += result[key];
    }
    if (result.claimed === 0 && result.recovered === 0) {
      return total;
    }
  }
  throw new Error(
    `drainOutbox: messages still due after ${String(maxPasses)} passes`,
  );
};
