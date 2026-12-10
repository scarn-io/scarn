import { and, eq } from "drizzle-orm";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { concurrencyGroups } from "@/lib/db/schema";

/** The project's group rows of `kind` named `name`: at most one. */
export const groupRowsOf = async (
  projectId: UuidV7,
  kind: "step" | "schedule" | "named" | "chat",
  name: string,
) =>
  await getDb()
    .select()
    .from(concurrencyGroups)
    .where(
      and(
        eq(concurrencyGroups.projectId, projectId),
        eq(concurrencyGroups.kind, kind),
        eq(concurrencyGroups.name, name),
      ),
    );

/** The project's only group row of `kind` named `name`. */
export const groupRowOf = async (
  projectId: UuidV7,
  kind: "step" | "schedule" | "named" | "chat",
  name: string,
) => {
  const rows = await groupRowsOf(projectId, kind, name);
  const [row] = rows;
  if (!row || rows.length !== 1) {
    throw new Error(
      `Expected one ${kind} group '${name}', found ${String(rows.length)}`,
    );
  }
  return row;
};
