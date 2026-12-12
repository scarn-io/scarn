import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { CoreError } from "@scarn/core/lib/errors";

const chatConfigLabel = (source: string) =>
  source === "project"
    ? "the project's chat defaults"
    : `chat config ${source}`;

/**
 * Deleting a named group that an active step version, live schedule rule or
 * chat config source still refers to (409).
 */
export class ConcurrencyGroupInUseError extends CoreError {
  constructor(
    name: string,
    references: {
      stepKeys: readonly string[];
      scheduleIds: readonly UuidV7[];
      eventRuleIds: readonly UuidV7[];
      chatConfigs: readonly string[];
    },
  ) {
    const users = [
      ...references.stepKeys.map((key) => `step ${key}`),
      ...references.scheduleIds.map((id) => `schedule ${id}`),
      ...references.eventRuleIds.map((id) => `event rule ${id}`),
      ...references.chatConfigs.map(chatConfigLabel),
    ];
    super({
      code: "CONCURRENCY_GROUP_IN_USE",
      message: `Concurrency group "${name}" is used by ${users.join(", ")}. Remove it from those first.`,
      status: 409,
      meta: {
        name,
        stepKeys: [...references.stepKeys],
        scheduleIds: [...references.scheduleIds],
        eventRuleIds: [...references.eventRuleIds],
        chatConfigs: [...references.chatConfigs],
      },
    });
  }
}
