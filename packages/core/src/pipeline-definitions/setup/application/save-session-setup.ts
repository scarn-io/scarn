import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { isUniqueViolation } from "@scarn/core/lib/db/unique-violation";
import { CoreValidationError, PersistenceError } from "@scarn/core/lib/errors";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  libraryOrigin,
  versionAuthorId,
} from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import { findLibraryEntry } from "@scarn/core/pipeline-definitions/library/domain/library-bundle";
import { draftBuildHash } from "@scarn/core/pipeline-definitions/builder/domain/build-hash";
import {
  loadBuilderSessionBundle,
  type BuilderSessionBundle,
} from "@scarn/core/pipeline-definitions/builder/application/builder-session";
import type {
  BuilderLibraryPick,
  BuilderLibraryPickRepo,
} from "@scarn/core/pipeline-definitions/builder/application/builder-library-pick-repo";
import {
  assertBuilderSessionBasesCurrent,
  saveBuilderSessionInTx,
  type SaveBuilderSessionDeps,
} from "@scarn/core/pipeline-definitions/builder/application/activate-builder-session";
import type { SaveBuilderSessionSetupResult } from "@scarn/core/pipeline-definitions/builder/contracts/save-builder-session-contracts";
import {
  CustomSetupEntity,
  LibrarySetupEntity,
  type LibrarySetupInputs,
  type SetupEntity,
} from "../domain/setup-entity";
import { SetupKeyTakenError } from "../domain/setup-install-errors";
import type { SetupKeyRef } from "./setup-repo";
import type { LibraryPackageInfo } from "./library-package-info";
import { setupToContract } from "./setup-contract-mapper";
import { assertSetupRebuildKeepsDependents } from "./setup-rebuild-guards";
import {
  findSaveClashes,
  suggestBaseKey,
  type SetupKeyClashDeps,
} from "./setup-key-clashes";

export type SaveSessionSetupDeps = SaveBuilderSessionDeps &
  SetupKeyClashDeps & {
    builderLibraryPickRepo: Pick<
      BuilderLibraryPickRepo,
      "findNewestByBuildHash" | "listBySession"
    >;
    libraryPackageInfo: LibraryPackageInfo;
  };

/** How many `<base>-<n>` candidates to try for a free custom base key. */
const SUGGESTION_ATTEMPTS = 20;

/** The keys `steps`, the bundle's pipeline and its automation hold, steps first. */
const bundleKeys = async (
  steps: BuilderSessionBundle["steps"],
  bundle: BuilderSessionBundle,
  deps: SaveSessionSetupDeps,
  tx: DbExecutor,
): Promise<{ keys: SetupKeyRef[]; pipelineKey: string | null }> => {
  const handle = bundle.pipeline
    ? await deps.pipelineGraphRepo.loadHandle(bundle.pipeline.pipelineGraphId, tx)
    : null;
  if (bundle.pipeline && !handle) {
    throw new PersistenceError(
      `Pipeline ${bundle.pipeline.pipelineGraphId} of version ${bundle.pipeline.id} is missing`,
    );
  }
  const [automation] = bundle.automation
    ? await deps.automationRepo.loadMany([bundle.automation.automationId], tx)
    : [];
  if (bundle.automation && !automation) {
    throw new PersistenceError(
      `Automation ${bundle.automation.automationId} of version ${bundle.automation.id} is missing`,
    );
  }
  return {
    keys: [
      ...steps.map((step) => ({ definitionKind: "step" as const, key: step.key })),
      ...(handle ? [{ definitionKind: "pipeline" as const, key: handle.key }] : []),
      ...(automation
        ? [{ definitionKind: "automation" as const, key: automation.key }]
        : []),
    ],
    pipelineKey: handle?.key ?? null,
  };
};

/**
 * The pick the session's latest draft is exactly the build of, matched by
 * build hash (decision 33): the newest such pick, else null.
 */
const matchingPick = async (
  sessionId: UuidV7,
  deps: SaveSessionSetupDeps,
  tx: DbExecutor,
): Promise<{
  pick: BuilderLibraryPick | null;
  steps: BuilderSessionBundle["steps"];
}> => {
  const draft = await deps.builderDraftRepo.findLatestDraft(sessionId, tx);
  if (!draft) return { pick: null, steps: [] };
  const versions = await deps.builderDraftRepo.loadDraftVersions(draft, tx);
  return {
    pick: await deps.builderLibraryPickRepo.findNewestByBuildHash(
      sessionId,
      draftBuildHash(versions),
      tx,
    ),
    steps: versions.steps,
  };
};

/** The first `<baseKey>-<n>` no live setup has, for a custom setup's base key. */
const suggestCustomBaseKey = async (
  projectId: UuidV7,
  baseKey: string,
  deps: SaveSessionSetupDeps,
  tx: DbExecutor,
): Promise<string | null> => {
  for (let n = 2; n < 2 + SUGGESTION_ATTEMPTS; n++) {
    const candidate = `${baseKey}-${String(n)}`;
    if (!(await deps.setupRepo.findLiveByKey(projectId, candidate, tx))) {
      return candidate;
    }
  }
  return null;
};

/** A free base key for the pick's entry and options, rebuilt under it. */
const suggestPickBaseKey = async (
  projectId: UuidV7,
  pick: BuilderLibraryPick,
  deps: SaveSessionSetupDeps,
  tx: DbExecutor,
): Promise<string | null> => {
  const entry = findLibraryEntry(pick.entryRef);
  return entry
    ? await suggestBaseKey(projectId, entry, pick.options, pick.baseKey, deps, tx)
    : null;
};

const writeSetup = async (
  setup: SetupEntity,
  isNew: boolean,
  deps: Pick<SaveSessionSetupDeps, "setupRepo">,
  tx: DbExecutor,
): Promise<SetupEntity> => {
  try {
    return isNew
      ? await deps.setupRepo.insert(setup, tx)
      : await deps.setupRepo.update(setup, tx);
  } catch (error) {
    if (error instanceof Error && isUniqueViolation(error)) {
      throw new SetupKeyTakenError(
        setup.key,
        [
          {
            definitionKind: "setup",
            key: setup.key,
            owner: { kind: "setup", key: setup.key },
          },
        ],
        null,
        "save",
      );
    }
    throw error;
  }
};

/**
 * Within `tx`, after the caller has locked the session: Save through a
 * setup (setups-and-library decisions 33–35). When the session's latest
 * draft is exactly the build of one of its library picks, the newest such
 * pick gives a library setup its entry, version, options and base key;
 * otherwise the session saves a custom setup forked from its latest pick's
 * entry, if any, with base key `baseKey` (the pipeline's key when omitted).
 * The session is the setup's conversation: its first Save creates the
 * setup, a later one updates it, turning it library or custom as the drafts
 * now are. The drafts are made active and owned by the setup, and it is
 * turned on the first time (decision 16).
 *
 * Fails before writing anything on a stale `base` (409
 * `BUILDER_BUNDLE_BASE_STALE`); when a key is live and owned by git or
 * another setup, or the base key is another live setup's (409
 * `SETUP_KEY_TAKEN`, naming each owner and a free base key); before the
 * first draft (422 `BUILDER_SESSION_EMPTY`).
 */
export const saveSessionSetupInTx = async (
  {
    projectId,
    sessionId,
    baseKey,
  }: { projectId: UuidV7; sessionId: UuidV7; baseKey?: string | undefined },
  actorId: UserAuthorizationService["actorId"],
  deps: SaveSessionSetupDeps,
  tx: DbExecutor,
): Promise<SaveBuilderSessionSetupResult & { createdPipelineId: string | null }> => {
  const bundle = await loadBuilderSessionBundle(sessionId, deps, tx);
  if (bundle.draftId === null) {
    throw new CoreValidationError(
      "This chat has no drafts to save yet",
      "BUILDER_SESSION_EMPTY",
      { conversationId: sessionId },
    );
  }
  await assertBuilderSessionBasesCurrent(bundle, deps, tx);
  const { pick, steps: draftSteps } = await matchingPick(sessionId, deps, tx);
  const savedSteps = pick ? draftSteps : bundle.steps;
  const { keys, pipelineKey } = await bundleKeys(
    savedSteps,
    bundle,
    deps,
    tx,
  );
  if (keys.length === 0) {
    throw new CoreValidationError(
      "This chat has no drafts to save yet",
      "BUILDER_SESSION_EMPTY",
      { conversationId: sessionId },
    );
  }
  const existing = await deps.setupRepo.findLiveByConversationId(
    projectId,
    sessionId,
    tx,
  );
  const inputs: LibrarySetupInputs | null = pick
    ? {
        key: pick.baseKey,
        entryRef: pick.entryRef,
        versionSpec: pick.resolvedVersion,
        resolvedVersion: pick.resolvedVersion,
        options: pick.options,
      }
    : null;
  const key = inputs?.key ?? existing?.key ?? baseKey ?? pipelineKey;
  if (!key) {
    throw new CoreValidationError(
      "A setup without a pipeline needs a base key",
      "SETUP_BASE_KEY_REQUIRED",
    );
  }
  const clashes = await findSaveClashes(
    projectId,
    key,
    keys,
    existing?.id ?? null,
    deps,
    tx,
  );
  if (clashes.length > 0) {
    throw new SetupKeyTakenError(
      key,
      clashes,
      pick
        ? await suggestPickBaseKey(projectId, pick, deps, tx)
        : clashes.some((clash) => clash.definitionKind === "setup")
          ? await suggestCustomBaseKey(projectId, key, deps, tx)
          : null,
      "save",
    );
  }

  if (existing) {
    const ownedKeys = (await deps.setupRepo.listKeys(existing.id, tx)).filter(
      (each) => each.ownedUntil === null,
    );
    await assertSetupRebuildKeepsDependents(
      existing,
      "save",
      { ownedKeys, archivedKeys: [], nextSteps: savedSteps },
      deps,
      tx,
    );
  }

  const now = deps.timeProvider.now();
  const createdByUserId = versionAuthorId(actorId);
  let next: SetupEntity;
  if (inputs) {
    next = !existing
      ? LibrarySetupEntity.create({
          ...inputs,
          projectId,
          conversationId: sessionId,
          createdByUserId,
          now,
        })
      : existing.kind === "library"
        ? existing.withInputs(inputs, now)
        : existing.asLibrary(inputs, now);
  } else if (!existing) {
    const [latestPick] = await deps.builderLibraryPickRepo.listBySession(
      sessionId,
      tx,
    );
    next = CustomSetupEntity.create({
      projectId,
      key,
      conversationId: sessionId,
      forkedFrom: latestPick
        ? {
            entryRef: latestPick.entryRef,
            resolvedVersion: latestPick.resolvedVersion,
          }
        : null,
      createdByUserId,
      now,
    });
  } else {
    next =
      existing.kind === "library" ? existing.asCustom(now) : existing.touch(now);
  }
  const setup = await writeSetup(next, !existing, deps, tx);

  const [publisher, entryKey] = pick ? pick.entryRef.split("/") : [];
  const saved = await saveBuilderSessionInTx(sessionId, actorId, deps, tx, {
    setupId: setup.id,
    origin:
      pick && publisher && entryKey
        ? libraryOrigin(publisher, entryKey, pick.resolvedVersion)
        : null,
  });
  await deps.setupRepo.addKeys(setup, keys, now, tx);
  const owned = await deps.setupRepo.listKeys(setup.id, tx);
  return {
    ...saved,
    setup: setupToContract(setup, owned, deps.libraryPackageInfo.version),
  };
};
