import { z } from "zod";

/**
 * Registry of managed runtimes: worker-supplied containers a `defineCodeStep` can run
 * in instead of the project's devcontainer (`Runtime.managed.<id>()`). The
 * identifier is the runtime family plus its major line. Image, distro and patch
 * version are worker registry details and never appear here.
 *
 * The SDK's copy of the identifier list, for `Runtime.managed`. Core and the
 * worker use `@scarn/shared-core/environment`'s;
 * `packages/shared-core/tests/environment/sdk-copies.test.ts` checks the two
 * match.
 */

export const MANAGED_RUNTIME_IDS = ["bun1", "node24"] as const;

export type ManagedRuntimeId = (typeof MANAGED_RUNTIME_IDS)[number];

/** The runtime a `defineCodeStep` gets when it declares none. */
export const DEFAULT_CODE_STEP_RUNTIME_ID = "bun1" satisfies ManagedRuntimeId;

export const managedRuntimeIdSchema = z.enum(MANAGED_RUNTIME_IDS);
