import { describe, expect, test } from "bun:test";
import {
  pruneSecretDeliveries,
  SECRET_DELIVERY_RETENTION_DAYS,
} from "@/secrets/secret-delivery/application/prune-secret-deliveries";
import { fixedTimeProvider } from "tests/utils";

const DAY_MS = 24 * 60 * 60 * 1_000;
const NOW = new Date("2026-10-21T12:00:00.000Z");

const inMemoryRepo = (deliveredAt: Date[]) => {
  let rows = [...deliveredAt];
  return {
    remaining: () => rows,
    deleteOlderThan: (cutoff: Date) => {
      const before = rows.length;
      rows = rows.filter((at) => at.getTime() >= cutoff.getTime());
      return Promise.resolve(before - rows.length);
    },
  };
};

describe("pruneSecretDeliveries", () => {
  test("keeps deliveries from the last 90 days and deletes older ones", async () => {
    const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY_MS);
    const recent = daysAgo(1);
    const atCutoff = daysAgo(SECRET_DELIVERY_RETENTION_DAYS);
    const old = daysAgo(SECRET_DELIVERY_RETENTION_DAYS + 1);
    const ancient = daysAgo(400);
    const repo = inMemoryRepo([recent, atCutoff, old, ancient]);

    const result = await pruneSecretDeliveries({
      secretDeliveryRepo: repo,
      timeProvider: fixedTimeProvider(NOW),
    });

    expect(SECRET_DELIVERY_RETENTION_DAYS).toBe(90);
    expect(result).toEqual({ deleted: 2 });
    expect(repo.remaining()).toEqual([recent, atCutoff]);
  });
});
