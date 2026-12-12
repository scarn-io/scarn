import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import { createUuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { libraryEntryRef, type LibraryEntry } from "@scarn/sdk/library";
import {
  findLibraryEntry,
  libraryBuildToBundle,
  libraryEntryNotOpenableError,
} from "@scarn/core/pipeline-definitions/library/domain/library-bundle";
import {
  assertLibraryBaseKey,
  parseLibraryOptions,
  runLibraryBuild,
} from "@scarn/core/pipeline-definitions/library/domain/library-build";
import type { LibraryPackageInfo } from "@scarn/core/pipeline-definitions/setup/application/library-package-info";
import {
  saveLibraryPickInputSchema,
  type BuilderBundleContract,
  type SaveBuilderDraftsResult,
  type SaveLibraryPickInput,
} from "../contracts/builder-bundle-contracts";
import { libraryOrigin, versionAuthorId } from "../domain/version-origin";
import { lockBuilderSession } from "./builder-session";
import type { BuilderLibraryPickRepo } from "./builder-library-pick-repo";
import {
  draftBundleInTx,
  type BuilderDraftTarget,
  type SaveBuilderDraftsDeps,
} from "./save-builder-drafts";

export type SaveLibraryPickDeps = SaveBuilderDraftsDeps & {
  builderLibraryPickRepo: Pick<BuilderLibraryPickRepo, "insert">;
  libraryPackageInfo: LibraryPackageInfo;
};

/** A library entry built for the builder, with the inputs `build` ran with. */
export type PreparedLibraryPick = {
  entry: LibraryEntry;
  options: AnyJsonValue;
  baseKey: string;
  bundle: BuilderBundleContract;
};

/**
 * Builds `entry` with `options` under `baseKey` (its `defaultBaseKey` when
 * omitted) as a builder bundle. Throws `SETUP_BASE_KEY_INVALID` or
 * `LIBRARY_OPTIONS_INVALID` for bad input and `LIBRARY_ENTRY_NOT_OPENABLE`
 * when the builder can't hold the build.
 */
export const prepareLibraryPick = (
  entry: LibraryEntry,
  rawOptions: AnyJsonValue,
  rawBaseKey: string | undefined,
): PreparedLibraryPick => {
  const baseKey = rawBaseKey ?? entry.defaultBaseKey;
  assertLibraryBaseKey(baseKey);
  const options = parseLibraryOptions(entry, rawOptions);
  const bundle = libraryBuildToBundle(runLibraryBuild(entry, options, baseKey));
  if (!bundle.ok) {
    throw libraryEntryNotOpenableError(libraryEntryRef(entry), bundle.reason);
  }
  return { entry, options, baseKey, bundle: bundle.bundle };
};

/**
 * Saves a prepared pick's bundle as the session's next draft inside `tx`,
 * its new versions with origin `library:<ref>@<version>`, and records the
 * pick with the draft it saved and that draft's build hash
 * (setups-and-library decision 33).
 */
export const saveLibraryPickInTx = async (
  target: Omit<BuilderDraftTarget, "origin">,
  pick: PreparedLibraryPick,
  deps: SaveLibraryPickDeps,
  tx: DbExecutor,
): Promise<SaveBuilderDraftsResult> => {
  const resolvedVersion = deps.libraryPackageInfo.version;
  const drafted = await draftBundleInTx(
    {
      ...target,
      origin: libraryOrigin(
        pick.entry.publisher,
        pick.entry.key,
        resolvedVersion,
      ),
    },
    pick.bundle,
    deps,
    tx,
  );
  await deps.builderLibraryPickRepo.insert(
    {
      id: createUuidV7(),
      builderSessionId: target.sessionId,
      builderDraftId: drafted.draft.id,
      entryRef: libraryEntryRef(pick.entry),
      resolvedVersion,
      options: pick.options,
      baseKey: pick.baseKey,
      buildHash: drafted.buildHash,
      createdAt: deps.timeProvider.now(),
    },
    tx,
  );
  return drafted.result;
};

/**
 * `POST /projects/:projectId/builder/sessions/:sessionId/drafts` with
 * `{ entry, options, baseKey? }`: runs the library entry's `build` on the
 * server and saves the result as the session's next draft, recording the
 * pick (setups-and-library decision 33). Picking a new base key is another
 * pick. 404 for an unknown entry, 422 `LIBRARY_OPTIONS_INVALID` or
 * `LIBRARY_ENTRY_NOT_OPENABLE` with nothing written. Needs `pipelines:write`.
 */
export const saveLibraryPick = async (
  input: SaveLibraryPickInput,
  {
    userAuthz,
    dbExecutor,
    ...deps
  }: SaveLibraryPickDeps & {
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<SaveBuilderDraftsResult> => {
  const parsed = saveLibraryPickInputSchema.parse(input);
  const { projectId, sessionId } = parsed;
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
    dbExecutor,
  });
  const entry = findLibraryEntry(parsed.entry);
  if (!entry) {
    throw new ResourceNotFoundError("Library entry", parsed.entry);
  }
  const pick = prepareLibraryPick(entry, parsed.options, parsed.baseKey);
  const run = async (tx: DbExecutor) => {
    await lockBuilderSession(projectId, sessionId, deps, tx);
    return await saveLibraryPickInTx(
      {
        projectId,
        sessionId,
        savedByTaskRunId: null,
        createdByUserId: versionAuthorId(userAuthz.actorId),
      },
      pick,
      deps,
      tx,
    );
  };
  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};
