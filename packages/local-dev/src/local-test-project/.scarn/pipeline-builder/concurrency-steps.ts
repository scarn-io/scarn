/**
 * Code steps for the `ld-concurrency` pipeline and the `ld-concurrency-sync`
 * automation. Each sleeps for `holdSeconds` so the Task holds its place in
 * its concurrency groups long enough to watch others wait or be dropped.
 * Every step declares its limits itself, so they apply however a Task of the
 * step starts: a pipeline, a schedule, Run now or a standalone Task.
 */
import { defineCodeStep } from "@scarn/sdk/steps";
import { z } from "zod";

import { branch, inventory } from "./concurrency-groups";

const DEFAULT_HOLD_SECONDS = 20;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const hold = z.object({ holdSeconds: z.number().optional() });
const held = z.object({ heldSeconds: z.number() });

async function holdFor(holdSeconds: number | undefined): Promise<number> {
  const seconds = holdSeconds ?? DEFAULT_HOLD_SECONDS;
  await sleep(seconds * 1000);
  return seconds;
}

/** No limit: starts at once and fans out to the two branch writers. */
export const planChange = defineCodeStep({
  key: "plan-change",
  name: "Plan the change",
  inputSchema: z.object({
    title: z.string(),
    holdSeconds: z.number().optional(),
  }),
  resultSchema: z.object({ title: z.string(), holdSeconds: z.number() }),
  fn: ({ title, holdSeconds }) => ({
    title,
    holdSeconds: holdSeconds ?? DEFAULT_HOLD_SECONDS,
  }),
});

/** Only the named `branch` group: takes turns with `write-change-test`. */
export const writeChange = defineCodeStep({
  key: "write-change",
  name: "Write the change",
  inputSchema: hold,
  resultSchema: held,
  concurrency: branch,
  fn: async ({ holdSeconds }) => ({ heldSeconds: await holdFor(holdSeconds) }),
});

/**
 * Stacked: its own limit (one per work item, none waiting) and `branch`. It
 * starts only when both have room.
 */
export const writeChangeTest = defineCodeStep({
  key: "write-change-test",
  name: "Write a test for the change",
  inputSchema: hold,
  resultSchema: held,
  concurrency: [{ max: 1, waiting: 0 }, branch],
  fn: async ({ holdSeconds }) => ({ heldSeconds: await holdFor(holdSeconds) }),
});

/**
 * Its own project-wide limit: one preview deploy in the whole project and
 * one waiting. A third arrival is dropped with `Scarn.ConcurrencyGroupFull`.
 */
export const deployPreview = defineCodeStep({
  key: "deploy-preview",
  name: "Deploy a preview",
  inputSchema: z.object({
    change: held,
    test: held,
    holdSeconds: z.number().optional(),
  }),
  resultSchema: z.object({ url: z.string() }),
  concurrency: { per: "project", max: 1, waiting: 1 },
  fn: async ({ holdSeconds }) => {
    await holdFor(holdSeconds);
    return { url: "http://localhost:4173/" };
  },
});

/** Where a dropped `deploy-preview` lands: records which group was full. */
export const skipPreview = defineCodeStep({
  key: "skip-preview",
  name: "Skip the preview",
  inputSchema: z.object({ errorName: z.string(), message: z.string() }),
  resultSchema: z.object({ skipped: z.string() }),
  fn: ({ errorName, message }) => ({ skipped: `${errorName}: ${message}` }),
});

/** Joins the named, project-wide `inventory` group through its own step. */
export const syncInventory = defineCodeStep({
  key: "sync-inventory",
  name: "Sync inventory",
  inputSchema: hold,
  resultSchema: held,
  concurrency: inventory,
  fn: async ({ holdSeconds }) => ({ heldSeconds: await holdFor(holdSeconds) }),
});

/**
 * No limit of its own: the `audit-stock` schedule rule adds it to
 * `inventory`, so only its scheduled Tasks share that group.
 */
export const auditStock = defineCodeStep({
  key: "audit-stock",
  name: "Audit stock",
  inputSchema: hold,
  resultSchema: held,
  fn: async ({ holdSeconds }) => ({ heldSeconds: await holdFor(holdSeconds) }),
});
