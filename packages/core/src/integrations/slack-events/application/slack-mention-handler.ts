import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";
import type { InboundEventDispatchKey } from "../../inbound-events/application/inbound-event-adapter";
import type {
  SlackEventOutcome,
  SlackInboundEvent,
} from "../domain/slack-inbound-event";

/**
 * Resolves routing under the event claim without writing. Selected effects
 * execute in the independent dispatch transaction; unselected refusals execute
 * in the completion transaction, with no dispatch. Never called for bots or
 * inactive installations.
 */
export type SlackMentionHandler = {
  prepare(
    input: {
      event: SlackInboundEvent;
      installation: SlackInstallationEntity;
    },
    tx: DbTransaction,
  ): Promise<PreparedSlackMention>;
};

export type PreparedSlackMention = {
  selected: InboundEventDispatchKey | null;
  alsoMatched: InboundEventDispatchKey[];
  senderName?: string | null;
  execute(tx: DbTransaction): Promise<SlackEventOutcome>;
};
