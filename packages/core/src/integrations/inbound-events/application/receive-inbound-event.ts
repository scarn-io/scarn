import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { InboundEventRepo, StoredInboundEvent } from "./inbound-event-repo";

export type InboundEventIngressDecision<Value, Reply> =
  | { kind: "accepted"; value: Value }
  | { kind: "reply"; reply: Reply };

/** Verification precedes identification and storage, including for duplicates. */
export type InboundEventReceiveAdapter<Input, Verified, Event, Reply = never> = {
  verify(input: Input): InboundEventIngressDecision<Verified, Reply> |
    Promise<InboundEventIngressDecision<Verified, Reply>>;
  identify(verified: Verified): InboundEventIngressDecision<Event, Reply> |
    Promise<InboundEventIngressDecision<Event, Reply>>;
  toStored(event: Event, receivedAt: Date): StoredInboundEvent;
};

export type ReceiveInboundEventResult<Event, Reply = never> =
  | { outcome: "stored"; id: UuidV7; event: Event }
  | { outcome: "duplicate"; event: Event }
  | { outcome: "reply"; reply: Reply };

/**
 * Durably receives one delivery. The transport acknowledges only after this
 * resolves, then schedules processing for a newly stored id, never a duplicate.
 * Provider handshakes and rejected requests can reply without touching storage.
 */
export const receiveInboundEvent = async <Input, Verified, Event, Reply>(
  input: Input,
  deps: {
    adapter: InboundEventReceiveAdapter<Input, Verified, Event, Reply>;
    inboundEventRepo: Pick<InboundEventRepo, "insertIfNew">;
    timeProvider: TimeProvider;
  },
): Promise<ReceiveInboundEventResult<Event, Reply>> => {
  const verified = await deps.adapter.verify(input);
  if (verified.kind === "reply") {
    return { outcome: "reply", reply: verified.reply };
  }
  const identified = await deps.adapter.identify(verified.value);
  if (identified.kind === "reply") {
    return { outcome: "reply", reply: identified.reply };
  }
  const event = deps.adapter.toStored(
    identified.value,
    deps.timeProvider.now(),
  );
  return await deps.inboundEventRepo.insertIfNew(event)
    ? { outcome: "stored", id: event.id, event: identified.value }
    : { outcome: "duplicate", event: identified.value };
};
