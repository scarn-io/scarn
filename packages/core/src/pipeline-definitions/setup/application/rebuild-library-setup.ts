import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  PersistenceError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import type { AnyJsonObject, AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import { upsertStepDefinition } from "@scarn/core/pipeline-definitions/step-definition/application/upsert-step-definition";
import { publishPipelineGraphVersion } from "@scarn/core/pipeline-definitions/pipeline-graph/application/publish-pipeline-graph-version";
import { PipelineGraphEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-entity";
import { publishAutomationDocument } from "@scarn/core/pipeline-definitions/automation/application/publish-automation";
import { enableAutomation } from "@scarn/core/pipeline-definitions/automation/application/manage-automations";
import {
  actorProvenance,
  libraryOrigin,
} from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import { findLibraryEntry } from "@scarn/core/pipeline-definitions/library/domain/library-bundle";
import {
  parseLibraryOptions,
  runLibraryBuild,
} from "@scarn/core/pipeline-definitions/library/domain/library-build";
import { stepSpecToUpsertBody } from "@scarn/sdk/definitions/steps";
import type { LibraryBuild } from "@scarn/sdk/library";
import {
  reconfigureSetupInputSchema,
  setupActionInputSchema,
  type RebuildSetupResult,
  type ReconfigureSetupInput,
  type SetupActionInput,
} from "../contracts/setup-action-contracts";
import type { LibrarySetupEntity, SetupEntity } from "../domain/setup-entity";
import {
  SetupKeyTakenError,
  SetupAutomationNotProjectScopeError,
} from "../domain/setup-install-errors";
import {
  SetupNotActiveError,
  SetupNotLibraryError,
  SetupUpgradeRequiredError,
  type SetupAction,
} from "../domain/setup-rebuild-errors";
import { archiveSetupDefinitions } from "./archive-setup-definitions";
import {
  stepEntrypoint,
  type InstallLibrarySetupDeps,
} from "./install-library-setup";
import { setupToContract } from "./setup-contract-mapper";
import { buildKeys, findSaveClashes } from "./setup-key-clashes";
import {
  assertSetupRebuildKeepsDependents,
  parseStoredSetupOptions,
} from "./setup-rebuild-guards";
import type { SetupKeyRef, SetupRepo } from "./setup-repo";

export type RebuildLibrarySetupDeps = InstallLibrarySetupDeps;

type RebuildDeps = RebuildLibrarySetupDeps & {
  userAuthz: UserAuthorizationService;
  dbExecutor?: DbExecutor | undefined;
};

const refId = (ref: SetupKeyRef) => `${ref.definitionKind}:${ref.key}`;

/** The live setup `setupId` in the project, or 404. */
export const loadSetupForAction = async (
  projectId: UuidV7,
  setupId: UuidV7,
  deps: { setupRepo: Pick<SetupRepo, "findById"> },
  tx: DbExecutor,
): Promise<SetupEntity> => {
  const setup = await deps.setupRepo.findById(projectId, setupId, tx);
  if (!setup) throw new ResourceNotFoundError("Setup", setupId);
  return setup;
};

const requireRebuildable = (
  setup: SetupEntity,
  action: SetupAction,
): LibrarySetupEntity => {
  if (!setup.isLive || setup.state !== "active") {
    throw new SetupNotActiveError(setup, action);
  }
  if (setup.kind !== "library") throw new SetupNotLibraryError(setup, action);
  return setup;
};

/**
 * Rebuilds a library setup (setups-and-library decisions 20–22): runs the
 * entry's `build` with `options` under the setup's base key with the
 * server's bundled SDK, and, in one transaction, writes the result as the
 * setup's own action. Steps, the pipeline and the automation dedupe on
 * content, so only what changed gets a new version. An owned key the new
 * build no longer returns is archived (an automation is disabled, as it
 * has no archive); a new key is added to the setup, and must be free. The
 * automation keeps its enabled state; one the setup didn't have yet is
 * turned on, as an install does.
 *
 * Guards run before the first write: the options must parse (`options`
 * given: 422 `LIBRARY_OPTIONS_INVALID`; stored options at a new version:
 * 422 `SETUP_OPTIONS_STALE`), and no definition outside the setup may use
 * a step whose input or result schema changes or a key that is archived
 * (409 `SETUP_REBUILD_BREAKS_DEPENDENTS`).
 */
const rebuildLibrarySetup = async (
  {
    projectId,
    setupId,
    action,
    options: newOptions,
  }: {
    projectId: UuidV7;
    setupId: UuidV7;
    action: "reconfigure" | "upgrade";
    /** Reconfigure's new options; Upgrade keeps the stored ones. */
    options?: AnyJsonValue;
  },
  { userAuthz, dbExecutor, ...deps }: RebuildDeps,
): Promise<RebuildSetupResult> => {
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
    dbExecutor,
  });
  const packageInfo = deps.libraryPackageInfo;
  const actorId = userAuthz.actorId;

  const run = async (tx: DbExecutor): Promise<RebuildSetupResult> => {
    const setup = requireRebuildable(
      await loadSetupForAction(projectId, setupId, deps, tx),
      action,
    );
    if (
      action === "reconfigure" &&
      setup.resolvedVersion !== packageInfo.version
    ) {
      throw new SetupUpgradeRequiredError(
        setup,
        setup.resolvedVersion,
        packageInfo.version,
      );
    }
    const entry = findLibraryEntry(setup.entryRef);
    if (!entry) throw new ResourceNotFoundError("Library entry", setup.entryRef);
    const options =
      newOptions === undefined
        ? parseStoredSetupOptions(setup, entry, setup.options, packageInfo.version)
        : parseLibraryOptions(entry, newOptions);
    const built: LibraryBuild = runLibraryBuild(entry, options, setup.key);
    if (built.automation && built.automation.scope !== "project") {
      throw new SetupAutomationNotProjectScopeError(
        setup.entryRef,
        built.automation.key,
      );
    }
    const stepBodies = built.steps.map((spec) => ({
      body: stepSpecToUpsertBody(spec),
      entrypointJson: stepEntrypoint(setup.entryRef, spec, packageInfo),
    }));

    const ownedKeys = (await deps.setupRepo.listKeys(setup.id, tx)).filter(
      (each) => each.ownedUntil === null,
    );
    const nextKeys = buildKeys(built);
    const next = new Set(nextKeys.map(refId));
    const owned = new Set(ownedKeys.map(refId));
    const archivedKeys = ownedKeys
      .filter((each) => !next.has(refId(each)))
      .map(({ definitionKind, key }) => ({ definitionKind, key }));
    const addedKeys = nextKeys.filter((each) => !owned.has(refId(each)));

    const clashes = await findSaveClashes(
      projectId,
      setup.key,
      addedKeys,
      setup.id,
      deps,
      tx,
    );
    if (clashes.length > 0) {
      throw new SetupKeyTakenError(setup.key, clashes, null, "save");
    }
    await assertSetupRebuildKeepsDependents(
      setup,
      action,
      {
        ownedKeys,
        archivedKeys,
        nextSteps: stepBodies.map(({ body }) => ({
          key: body.key,
          inputSchemaJson: body.inputSchemaJson as AnyJsonObject,
          resultSchemaJson: (body.resultSchemaJson ?? null) as AnyJsonObject | null,
        })),
      },
      deps,
      tx,
    );

    const [publisher, entryKey] = setup.entryRef.split("/");
    if (!publisher || !entryKey) {
      throw new PersistenceError(`Setup ${setup.id} has entry ref ${setup.entryRef}`);
    }
    const origin = libraryOrigin(publisher, entryKey, packageInfo.version);
    const provenance = actorProvenance(origin, actorId, {});
    const now = deps.timeProvider.now();

    const steps = [];
    for (const { body, entrypointJson } of stepBodies) {
      const step = await upsertStepDefinition(
        { ...body, entrypointJson, projectId, origin, setupId: setup.id },
        { ...deps, userAuthz, dbExecutor: tx },
      );
      steps.push({ key: step.key, id: step.id, version: step.version });
    }

    let pipeline: RebuildSetupResult["pipeline"] = null;
    if (built.pipeline) {
      const key = built.pipeline.key;
      const existing = await deps.pipelineGraphRepo.findHandleByKey(
        projectId,
        key,
        tx,
      );
      let handle =
        existing && existing.setupId === setup.id
          ? await deps.pipelineGraphRepo.lockHandle(existing.id, tx)
          : null;
      if (handle?.isArchived) {
        handle = await deps.pipelineGraphRepo.updateHandle(
          handle.unarchive(now),
          tx,
        );
      }
      handle ??= await deps.pipelineGraphRepo.insertHandle(
        PipelineGraphEntity.create({
          projectId,
          key,
          name: built.pipeline.document.title ?? key,
          currentVersionId: null,
          setupId: setup.id,
          createdAt: now,
          updatedAt: now,
        }),
        tx,
      );
      const published = await publishPipelineGraphVersion(
        handle,
        built.pipeline.document as unknown as AnyJsonObject,
        provenance,
        deps,
        tx,
      );
      if (!published.ok) throw published.error;
      pipeline = {
        id: published.value.handle.id,
        key,
        versionId: published.value.version.id,
        version: published.value.version.version,
      };
    }

    let automation: RebuildSetupResult["automation"] = null;
    if (built.automation) {
      const key = built.automation.key;
      const isNew = !owned.has(refId({ definitionKind: "automation", key }));
      const published = await publishAutomationDocument(
        projectId,
        key,
        built.automation.document as unknown as AnyJsonObject,
        provenance,
        deps,
        tx,
      );
      if (!published.ok) throw published.error;
      const locked = await deps.automationRepo.lockByKey(projectId, key, tx);
      if (!locked) {
        throw new PersistenceError(`Automation '${key}' is missing after publishing it`);
      }
      let current =
        locked.setupId === setup.id
          ? locked
          : await deps.automationRepo.update(locked.withSetupId(setup.id, now), tx);
      if (isNew && !current.enabled) {
        const enabled = await enableAutomation(current, actorId, deps, tx);
        if (!enabled.ok) throw enabled.error;
        current = enabled.value;
      }
      const latest = await deps.automationRepo.loadLatestActiveVersion(
        current.id,
        tx,
      );
      if (!latest) {
        throw new PersistenceError(`Automation '${key}' has no version after publishing it`);
      }
      automation = {
        id: current.id,
        key,
        versionId: latest.id,
        version: latest.version,
        enabled: current.enabled,
      };
    }

    await archiveSetupDefinitions(projectId, setup.id, archivedKeys, now, deps, tx);
    await deps.setupRepo.addKeys(setup, addedKeys, now, tx);
    const updated = await deps.setupRepo.update(
      setup.withInputs(
        {
          key: setup.key,
          entryRef: setup.entryRef,
          versionSpec: packageInfo.version,
          resolvedVersion: packageInfo.version,
          options,
        },
        now,
      ),
      tx,
    );
    const keys = await deps.setupRepo.listKeys(setup.id, tx);
    return {
      setup: setupToContract(updated, keys, packageInfo.version),
      steps,
      pipeline,
      automation,
      archived: archivedKeys,
    };
  };

  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};

/**
 * `POST /projects/:projectId/setups/:setupId/reconfigure` (decision 20):
 * rebuilds a live, active library setup with new options at its version
 * and base key. The server builds with its bundled SDK only, so a setup
 * built with another version must Upgrade first (409
 * `SETUP_UPGRADE_REQUIRED`). 409 `SETUP_NOT_ACTIVE` once a push took over
 * one of its keys or it is uninstalled; 409 `SETUP_NOT_LIBRARY` for a
 * custom setup. Needs `pipelines:write`.
 */
export const reconfigureSetup = async (
  input: ReconfigureSetupInput,
  deps: RebuildDeps,
): Promise<RebuildSetupResult> => {
  const parsed = reconfigureSetupInputSchema.parse(input);
  return await rebuildLibrarySetup(
    { ...parsed, action: "reconfigure" },
    deps,
  );
};

/**
 * `POST /projects/:projectId/setups/:setupId/upgrade` (decision 21):
 * rebuilds a live, active library setup with its stored options and base
 * key at the server's bundled SDK version, which becomes its
 * `resolvedVersion`. Manual only. 422 `SETUP_OPTIONS_STALE` when the
 * stored options no longer fit the entry ("Reconfigure first"). Needs
 * `pipelines:write`.
 */
export const upgradeSetup = async (
  input: SetupActionInput,
  deps: RebuildDeps,
): Promise<RebuildSetupResult> => {
  const parsed = setupActionInputSchema.parse(input);
  return await rebuildLibrarySetup({ ...parsed, action: "upgrade" }, deps);
};
