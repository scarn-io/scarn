import { UsageMeter } from "../domain/usage-meter-entity";
import type { UsageMeterIncrement } from "./usage-meter-repo";

/**
 * The meter as it stood just before `usage` was added by the single
 * `addUsage` statement that returned `added`. Only valid for non-negative
 * amounts: a negative amount may have been floored at 0.
 */
export const meterBeforeUsage = (
  added: UsageMeter,
  usage: UsageMeterIncrement,
): UsageMeter =>
  UsageMeter.rehydrate({
    ...added.toJSON(),
    writes: added.writes - (usage.writes ?? 0),
    reads: added.reads - (usage.reads ?? 0),
    storageBytes: added.storageBytes - (usage.storageBytes ?? 0),
    signalTokens: added.signalTokens - (usage.signalTokens ?? 0),
  });
