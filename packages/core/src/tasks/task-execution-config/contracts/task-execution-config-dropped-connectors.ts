import { z } from "zod";
import type { StoredTaskExecutionConfigColumns } from "./task-execution-config-stored";

const storedInlineConnectorIdsSchema = z.object({
  environmentJson: z
    .object({
      kind: z.literal("inline"),
      connectors: z.array(z.string()).optional(),
    })
    .nullish()
    .catch(null),
});

/**
 * The connector ids a v3/v4 row's inline environment turned on, which
 * reading it drops; `[]` for any other version or a row without them.
 */
export const readDroppedTaskExecutionConfigConnectorIds = (
  schemaVersion: number,
  columns: StoredTaskExecutionConfigColumns,
): string[] => {
  if (schemaVersion !== 3 && schemaVersion !== 4) return [];
  const parsed = storedInlineConnectorIdsSchema.safeParse(columns);
  return parsed.success ? (parsed.data.environmentJson?.connectors ?? []) : [];
};
