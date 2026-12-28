import type { EventKeyExpression } from "@scarn/sdk/contracts/automation-document";
import { createTolerantReader } from "@scarn/core/lib/db/stored-json";
import { storedEventKeyV1Schema } from "./automation-document-stored";

/**
 * Read-side schema for `automation_event_rules.concurrency_key_json`: the
 * rule's inline concurrency `key`, mirrored from the automation version's
 * document on every publish. Null means the rule has no key.
 *
 * Tolerant, not versioned: the row is a mirror rewritten from the versioned
 * automation document on every publish, so the document is the source of
 * truth. Uses the document reader's key-expression schema. See
 * `docs/persistence/json-columns.md`.
 */
export const readStoredEventRuleConcurrencyKey = createTolerantReader(
  storedEventKeyV1Schema
    .nullable()
    .transform((key): EventKeyExpression | null => key),
);
