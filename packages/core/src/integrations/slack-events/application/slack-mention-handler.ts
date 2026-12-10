import type { DbTransaction } from "@scarn/core/lib/db/db-executor";
import type { SlackInstallationEntity } from "@scarn/core/integrations/slack-installation/domain/slack-installation-entity";
import type {
  SlackEventOutcome,
  SlackInboundEvent,
} from "../domain/slack-inbound-event";

/**
 * Turns an `app_mention` into work (Phase 6 of
 * `docs/plans/slack-integration.md`). `processSlackEvent` calls it with the
 * claimed row, the workspace's active installation and the transaction that
 * holds the claim; the returned outcome is recorded in that transaction.
 * It is never called for a bot's own message or an inactive workspace.
 */
export type SlackMentionHandler = {
  handle(
    input: {
      event: SlackInboundEvent;
      installation: SlackInstallationEntity;
    },
    tx: DbTransaction,
  ): Promise<SlackEventOutcome>;
};
