import type {
  SetupContract,
  SetupKeyContract,
} from "../contracts/setup-contracts";
import { isNewerSdkVersion } from "../domain/sdk-version";
import type { SetupEntity, SetupKey } from "../domain/setup-entity";

const setupKeyToContract = (key: SetupKey): SetupKeyContract => ({
  definitionKind: key.definitionKind,
  key: key.key,
  ownedSince: key.ownedSince.toISOString(),
  ownedUntil: key.ownedUntil?.toISOString() ?? null,
});

/**
 * Whether Upgrade would rebuild `setup` with `serverVersion`, the server's
 * bundled `@scarn/sdk` (decision 21): a live, active library setup built
 * with an older version.
 */
export const setupUpgradeAvailable = (
  setup: SetupEntity,
  serverVersion: string,
): boolean =>
  setup.kind === "library" &&
  setup.isLive &&
  setup.state === "active" &&
  isNewerSdkVersion(serverVersion, setup.resolvedVersion);

export const setupToContract = (
  setup: SetupEntity,
  keys: readonly SetupKey[],
  serverVersion: string,
): SetupContract => {
  const base = {
    id: setup.id,
    projectId: setup.projectId,
    key: setup.key,
    conversationId: setup.conversationId,
    state: setup.state,
    createdByUserId: setup.createdByUserId,
    archivedAt: setup.archivedAt?.toISOString() ?? null,
    createdAt: setup.createdAt.toISOString(),
    updatedAt: setup.updatedAt.toISOString(),
    keys: keys.map(setupKeyToContract),
    upgradeAvailable: setupUpgradeAvailable(setup, serverVersion),
  };
  return setup.kind === "library"
    ? {
        ...base,
        kind: "library",
        entryRef: setup.entryRef,
        versionSpec: setup.versionSpec,
        resolvedVersion: setup.resolvedVersion,
        options: setup.options,
      }
    : {
        ...base,
        kind: "custom",
        entryRef: setup.entryRef,
        resolvedVersion: setup.resolvedVersion,
      };
};
