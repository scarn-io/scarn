import { z } from "zod";
import { createTolerantReader } from "@scarn/core/lib/db/stored-json";
import type { ConversationMessageExternalAuthor } from "../domain/conversation-message-entity";

/**
 * Read-side schema for `conversation_messages.author_external_json`.
 * Tolerant, not versioned: a snapshot of who wrote the message outside
 * Scarn, read only to show a name. Nothing branches on its structure.
 *
 * The column is null (no external author) or `{ provider, id, displayName }`.
 * Null reads as null. Any other value reads as an external author, with a
 * missing or non-string field read as `""` (shown as an unnamed author) and
 * other keys dropped, so every value reads and a person message keeps its
 * author in memory.
 *
 * Structural only and frozen here. See `docs/persistence/json-columns.md`.
 */
const storedString = z.string().catch("");

const storedExternalAuthorObjectSchema = z
  .object({
    provider: storedString,
    id: storedString,
    displayName: storedString,
  })
  .catch({ provider: "", id: "", displayName: "" });

const storedExternalAuthorSchema = z
  .unknown()
  .transform((value): ConversationMessageExternalAuthor | null =>
    value === null || value === undefined
      ? null
      : storedExternalAuthorObjectSchema.parse(value),
  );

/** Reads a message's `author_external_json`. */
export const readStoredConversationMessageExternalAuthor =
  createTolerantReader<ConversationMessageExternalAuthor | null>(
    storedExternalAuthorSchema,
  );
