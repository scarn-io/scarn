/**
 * Schedules and named groups: two hourly rules that never overlap, because
 * both are in the project-wide `inventory` group. `sync-inventory` joins it
 * through its step; `audit-stock`'s step has no limit, so the rule adds it,
 * next to a schedule limit of two runs (so only `inventory` can be full).
 * Seed leaves this automation disabled; Run now works anyway. Run now on one
 * rule while the other runs answers 409 naming `inventory`, and a tick that
 * comes due then is recorded as a skip naming it.
 */
import { defineAutomation, onEvent } from "@scarn/sdk/automations";
import { inventory } from "./concurrency-groups";
import { auditStock, syncInventory } from "./concurrency-steps";

const HOLD_SECONDS = 60;

export default defineAutomation({
  key: "ld-concurrency-sync",
  title: "Local dev: inventory jobs sharing a concurrency group",
  scope: "project",
  rules: [
    onEvent({
      key: "sync-inventory",
      event: "schedule",
      cron: "0 * * * *",
      to: () => syncInventory({ holdSeconds: HOLD_SECONDS }),
    }),
    onEvent({
      key: "audit-stock",
      event: "schedule",
      cron: "30 * * * *",
      concurrency: [{ max: 2, waiting: 0 }, inventory],
      to: () => auditStock({ holdSeconds: HOLD_SECONDS }),
    }),
  ],
});
