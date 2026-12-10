/**
 * The named concurrency groups the `ld-concurrency` demos share. Push
 * publishes them after environments and before the steps that use them.
 *
 * - `branch` is per work item: the steps that commit onto a work item's
 *   branch take turns, one at a time with one more waiting.
 * - `inventory` is per project: every Task that touches the shop's stock,
 *   whether a step started by hand or a schedule rule, runs alone and none
 *   waits. A schedule can only join a `per: "project"` group.
 */
import { defineConcurrencyGroup } from "@scarn/sdk/definitions/concurrency-groups";

export const branch = defineConcurrencyGroup({
  key: "branch",
  description: "Local dev: steps that commit onto a work item's branch",
  max: 1,
  waiting: 1,
});

export const inventory = defineConcurrencyGroup({
  key: "inventory",
  per: "project",
  description: "Local dev: anything that reads or writes the shop's stock",
  max: 1,
  waiting: 0,
});
