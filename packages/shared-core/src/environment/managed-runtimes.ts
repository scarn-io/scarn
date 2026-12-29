import { z } from "zod";

/**
 * Registry of managed runtimes: worker-supplied containers a `defineCodeStep` can run
 * in instead of the project's devcontainer (`Runtime.managed.<id>()`). The
 * identifier is the runtime family plus its major line. Image, distro and patch
 * version are worker registry details and never appear here.
 *
 * This module owns the identifier list for core and the worker. The SDK keeps a
 * copy for `Runtime.managed` (`packages/sdks/js/src/managed-runtimes.ts`), and
 * `tests/environment/sdk-copies.test.ts` checks the two lists match. Adding an
 * identifier is one entry here, one in the SDK copy and one worker registry
 * entry.
 */

export const MANAGED_RUNTIME_IDS = ["bun1", "node24"] as const;

export type ManagedRuntimeId = (typeof MANAGED_RUNTIME_IDS)[number];

/** The runtime a `defineCodeStep` gets when it declares none. */
export const DEFAULT_CODE_STEP_RUNTIME_ID = "bun1" satisfies ManagedRuntimeId;

export const managedRuntimeIdSchema = z.enum(MANAGED_RUNTIME_IDS).meta({
  id: "ManagedRuntimeId",
  description:
    "A worker-supplied runtime: the runtime family plus its major line, e.g. `bun1`.",
});

export function isManagedRuntimeId(value: string): value is ManagedRuntimeId {
  return (MANAGED_RUNTIME_IDS as readonly string[]).includes(value);
}
