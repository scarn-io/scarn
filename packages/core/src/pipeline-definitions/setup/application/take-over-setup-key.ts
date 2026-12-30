import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { VersionOrigin } from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import type { SetupState } from "../contracts/setup-terms";
import type { TakenOverFromContract } from "../contracts/setup-contracts";
import { assertKeysNotOwnedBySetup } from "./setup-ownership-guard";
import type { SetupKeyRef, SetupRepo } from "./setup-repo";

export type TakeOverSetupKeyDeps = {
  setupRepo: Pick<
    SetupRepo,
    "findLiveOwnersOfKeys" | "markKeyTakenOver" | "listKeys" | "update"
  >;
  timeProvider: TimeProvider;
};

/**
 * A push takes over a key a live setup owns (setups-and-library decision
 * 17): the setup's ownership of the key ends now, and the setup becomes
 * `graduating`, or `graduated` once it owns no keys (decision 18). Returns
 * the setup it was taken from, or null when no setup owned the key. The
 * caller writes the version and clears the definition's `setup_id` in the
 * same transaction.
 */
export const takeOverSetupKey = async (
  projectId: UuidV7,
  ref: SetupKeyRef,
  deps: TakeOverSetupKeyDeps,
  tx: DbExecutor,
): Promise<TakenOverFromContract | null> => {
  const [owner] = await deps.setupRepo.findLiveOwnersOfKeys(
    projectId,
    [ref],
    tx,
  );
  if (!owner) return null;
  const now = deps.timeProvider.now();
  await deps.setupRepo.markKeyTakenOver(owner.setup.id, ref, now, tx);
  const keys = await deps.setupRepo.listKeys(owner.setup.id, tx);
  const state: SetupState = keys.some((key) => key.ownedUntil === null)
    ? "graduating"
    : "graduated";
  if (owner.setup.state !== state) {
    await deps.setupRepo.update(owner.setup.withState(state, now), tx);
  }
  return {
    setupId: owner.setup.id,
    setupKey: owner.setup.key,
    graduated: state === "graduated",
  };
};

/** Whether a direct write from `origin` takes over a setup's key (decision 17). */
export const takesOverSetupKeys = (
  origin: VersionOrigin,
  allowSetupId: UuidV7 | null = null,
): boolean => origin === "push" && allowSetupId === null;

/**
 * Before a direct write of `ref` from `origin`: a push may write any key
 * (it takes it over with {@link takeOverSetupKey} once written); any other
 * write is refused when a setup other than `allowSetupId` owns it
 * (decision 19).
 */
export const assertDirectWriteAllowed = async (
  projectId: UuidV7,
  ref: SetupKeyRef,
  origin: VersionOrigin,
  deps: { setupRepo: Pick<SetupRepo, "findLiveOwnersOfKeys"> },
  tx: DbExecutor,
  { allowSetupId = null }: { allowSetupId?: UuidV7 | null } = {},
): Promise<void> => {
  if (takesOverSetupKeys(origin, allowSetupId)) return;
  await assertKeysNotOwnedBySetup(projectId, [ref], deps, tx, {
    allowSetupId,
  });
};
