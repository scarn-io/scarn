import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { StoredReadResult } from "@scarn/core/lib/db/stored-json";
import type {
  InboundEventCompletion,
  InboundEventDispatch,
  StoredInboundEvent,
} from "./inbound-event-repo";

export type InboundEventDispatchKey = Pick<
  InboundEventDispatch,
  "projectId" | "automationId" | "ruleKey"
>;

export type InboundEventProcessingContext = {
  /** Claim transaction for reads only; write dispatch effects through decide's tx. */
  tx: DbTransaction;
  /**
   * Serial, idempotent per-project/rule work under the event lock. Each new
   * decision and its effects commit in an independent transaction; a resumed
   * delivery returns its recorded decision without repeating the effects.
   * Returned decisions are terminal unless retryDispatch explicitly opts into
   * replaying its failed reason. Thrown errors roll back effects; an opted-in
   * adapter classifies and stores them in a fresh transaction. Other adapters
   * retain throw-to-retry behavior without storing a decision.
   * Do not write through the claim tx: independent work cannot see those writes
   * and may block on locks they hold.
   */
  dispatch(
    key: InboundEventDispatchKey,
    decide: (
      tx: DbTransaction,
    ) => Promise<Omit<InboundEventDispatch, keyof InboundEventDispatchKey>>,
  ): Promise<InboundEventDispatch>;
};

/** Provider decisions and notifications, independent of source-name types. */
export type InboundEventAdapter<Event> = {
  source: string;
  /** Opt-in durable retry; only explicitly classified failures are replayed. */
  retryDispatch?: {
    reason: string;
    // eslint-disable-next-line local/no-unknown-parameter-type -- catch values have no trusted shape
    classify(error: unknown): string | null;
  };
  read(event: StoredInboundEvent): StoredReadResult<Event>;
  process(
    event: Event,
    context: InboundEventProcessingContext,
  ): Promise<InboundEventCompletion>;
  afterCommit?(event: Event, completion: InboundEventCompletion): Promise<void>;
};
