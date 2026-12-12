import { z } from "zod";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import { createTolerantReader } from "@scarn/core/lib/db/stored-json";

/**
 * `standalone_conversation_turns.input_json` is opaque caller-owned JSON.
 * No code branches on its keys and no SQL reads inside it. Queue ownership,
 * concurrency snapshots and lifecycle are scalar columns, not input fields.
 */
export const readStoredStandaloneConversationTurnInput =
  createTolerantReader<AnyJsonValue | null>(z.json().nullable());
