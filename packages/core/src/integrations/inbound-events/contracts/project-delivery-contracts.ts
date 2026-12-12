import { z } from "zod";
import { uuidV7Schema } from "@scarn/core/common/contracts/uuid-v7";

/** Recent deliveries, newest first; bounded offset pagination ends at offset 10000. */
export const projectDeliveryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
  source: z.enum(["github", "slack"]).optional(),
  event: z.string().min(1).max(200).optional(),
  status: z.enum(["received", "processed", "failed"]).optional(),
});

/**
 * Metadata only. Association is by a project dispatch or current installation/repo
 * (GitHub v1) or workspace/channel (Slack v2) scope. An empty dispatch list and a
 * null reason mean no durable project decision was recorded, not a proven rule miss.
 */
export const projectDeliverySchema = z.object({
  id: uuidV7Schema,
  source: z.string(),
  event: z.string(),
  action: z.string().nullable(),
  status: z.enum(["received", "processed", "failed"]),
  reason: z.string().nullable(),
  receivedAt: z.iso.datetime(),
  processedAt: z.iso.datetime().nullable(),
  dispatches: z.array(
    z.object({
      automationId: uuidV7Schema.nullable(),
      ruleKey: z.string().nullable(),
      outcome: z.enum(["started", "held", "skipped", "failed"]),
      reason: z.string().nullable(),
      taskId: uuidV7Schema.nullable(),
      runId: uuidV7Schema.nullable(),
      turnId: uuidV7Schema.nullable().optional(),
    }),
  ),
});

export const projectDeliveryListSchema = z.object({
  items: z.array(projectDeliverySchema),
  nextOffset: z.number().int().nullable(),
});

export type ProjectDeliveryQuery = z.output<typeof projectDeliveryQuerySchema>;
export type ProjectDelivery = z.infer<typeof projectDeliverySchema>;
