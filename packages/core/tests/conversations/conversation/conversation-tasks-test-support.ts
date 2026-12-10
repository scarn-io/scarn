import { asc, eq } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { tasks } from "@/lib/db/schema";

/** A conversation's Tasks, oldest first. */
export const tasksOfConversation = async (conversationId: UuidV7) =>
  await getDb()
    .select()
    .from(tasks)
    .where(eq(tasks.conversationId, conversationId))
    .orderBy(asc(tasks.createdAt), asc(tasks.id));
