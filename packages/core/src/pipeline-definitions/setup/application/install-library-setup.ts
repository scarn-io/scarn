import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { isUniqueViolation } from "@scarn/core/lib/db/unique-violation";
import {
  PersistenceError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { AnalyticsPort } from "@scarn/core/lib/analytics/analytics-port";
import { AnalyticsEvents } from "@scarn/observability/analytics/events";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import { upsertStepDefinition } from "@scarn/core/pipeline-definitions/step-definition/application/upsert-step-definition";
import type { ResolveStepDefinitionTaskExecutionConfigDeps } from "@scarn/core/pipeline-definitions/step-definition/application/resolve-step-definition-task-execution-config";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { PipelineGraphVersionRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-version-repo";
import { publishPipelineGraphVersion } from "@scarn/core/pipeline-definitions/pipeline-graph/application/publish-pipeline-graph-version";
import { PipelineGraphEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-entity";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import type { AutomationScheduleRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-schedule-repo";
import type { AutomationEventRuleRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-event-rule-repo";
import type { ProjectRepo } from "@scarn/core/projects/project/application/project-repo";
import type { IntegrationRuleCheckDeps } from "@scarn/core/pipeline-definitions/automation/application/integration-rule-checks";
import { publishAutomationDocument } from "@scarn/core/pipeline-definitions/automation/application/publish-automation";
import { enableAutomation } from "@scarn/core/pipeline-definitions/automation/application/manage-automations";
import {
  actorProvenance,
  libraryOrigin,
  versionAuthorId,
  type VersionOrigin,
} from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import { findLibraryEntry } from "@scarn/core/pipeline-definitions/library/domain/library-bundle";
import { stepSpecToUpsertBody } from "@scarn/sdk/definitions/steps";
import type { StepDefinitionSpec } from "@scarn/sdk/definitions/steps";
import {
  packageEntrypointSchema,
  type PackageEntrypoint,
} from "@scarn/sdk/contracts/package-entrypoint";
import { libraryEntryRef, stepPackageFactory } from "@scarn/sdk/library";
import {
  assertLibraryBaseKey,
  parseLibraryOptions,
  runLibraryBuild,
} from "@scarn/core/pipeline-definitions/library/domain/library-build";
import {
  installLibrarySetupInputSchema,
  type InstallLibrarySetupInput,
  type InstallLibrarySetupResult,
} from "../contracts/install-library-setup-contracts";
import { LibrarySetupEntity } from "../domain/setup-entity";
import {
  LibraryPackageUnavailableError,
  LibraryStepUnsupportedError,
  SetupAutomationNotProjectScopeError,
  SetupKeyTakenError,
} from "../domain/setup-install-errors";
import type { LibraryPackageInfo } from "./library-package-info";
import type { SetupRepo } from "./setup-repo";
import { setupToContract } from "./setup-contract-mapper";
import { buildKeys, findClashes, suggestBaseKey } from "./setup-key-clashes";

export type InstallLibrarySetupDeps =
  ResolveStepDefinitionTaskExecutionConfigDeps &
  IntegrationRuleCheckDeps & {
    setupRepo: SetupRepo;
    projectRepo: Pick<ProjectRepo, "loadAccess">;
    libraryPackageInfo: LibraryPackageInfo;
    stepDefinitionRepo: StepDefinitionRepo;
    concurrencyGroupRepo: ConcurrencyGroupRepo;
    pipelineGraphRepo: PipelineGraphRepo;
    pipelineGraphVersionRepo: PipelineGraphVersionRepo;
    automationRepo: AutomationRepo;
    automationScheduleRepo: AutomationScheduleRepo;
    automationEventRuleRepo: AutomationEventRuleRepo;
    timeProvider: TimeProvider;
    analytics: AnalyticsPort;
  };

/**
 * A built step's package entrypoint: null for an agent step; for a code
 * step, the library factory that made it on the bundled `@scarn/sdk`,
 * called with the same options.
 */
export const stepEntrypoint = (
  entryRef: string,
  spec: StepDefinitionSpec,
  packageInfo: LibraryPackageInfo,
): PackageEntrypoint | null => {
  if (spec.kind !== "code") return null;
  const factory = stepPackageFactory(spec);
  if (!factory) throw new LibraryStepUnsupportedError(entryRef, spec.key);
  if (packageInfo.integrity === null) {
    throw new LibraryPackageUnavailableError(entryRef, packageInfo.version);
  }
  return packageEntrypointSchema.parse({
    kind: "package",
    package: factory.package,
    versionSpec: packageInfo.version,
    resolvedVersion: packageInfo.version,
    integrity: packageInfo.integrity,
    module: factory.module,
    factory: factory.factory,
    options: factory.options,
  });
};

/**
 * Installs a library entry as a setup (setups-and-library decision 16): builds
 * it with the bundled `@scarn/sdk` under `baseKey` (the entry's
 * `defaultBaseKey` when omitted), then, in one transaction and in push's
 * order, writes its steps, its pipeline and its automation, each owned by
 * the new setup and recorded with origin `library:<ref>@<version>` and the
 * installer. Installing turns it on: the versions are active and the
 * automation is enabled, with the installer as who enabled it.
 *
 * Fails before writing anything when the entry is unknown (404), its options
 * are invalid (422), its automation is work-item scoped (422), it has code
 * steps and the server doesn't know the package's integrity (503), or any of
 * its keys, or the base key itself, is already taken (409
 * `SETUP_KEY_TAKEN`, naming each clash's owner and a free base key). Needs
 * `pipelines:write`.
 */
export const installLibrarySetup = async (
  input: InstallLibrarySetupInput,
  {
    userAuthz,
    dbExecutor,
    ...deps
  }: InstallLibrarySetupDeps & {
    userAuthz: UserAuthorizationService;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<InstallLibrarySetupResult> => {
  const parsed = installLibrarySetupInputSchema.parse(input);
  const { projectId } = parsed;
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
    dbExecutor,
  });
  const entry = findLibraryEntry(parsed.entryRef);
  if (!entry) {
    throw new ResourceNotFoundError("Library entry", parsed.entryRef);
  }
  const entryRef = libraryEntryRef(entry);
  const baseKey = parsed.baseKey ?? entry.defaultBaseKey;
  assertLibraryBaseKey(baseKey);
  const options = parseLibraryOptions(entry, parsed.options);
  const built = runLibraryBuild(entry, options, baseKey);
  if (built.automation && built.automation.scope !== "project") {
    throw new SetupAutomationNotProjectScopeError(
      entryRef,
      built.automation.key,
    );
  }
  const packageInfo = deps.libraryPackageInfo;
  const stepBodies = built.steps.map((spec) => ({
    body: stepSpecToUpsertBody(spec),
    entrypointJson: stepEntrypoint(entryRef, spec, packageInfo),
  }));
  const origin: VersionOrigin = libraryOrigin(
    entry.publisher,
    entry.key,
    packageInfo.version,
  );
  const actorId = userAuthz.actorId;

  const run = async (tx: DbExecutor) => {
    const clashes = await findClashes(projectId, baseKey, built, deps, tx);
    if (clashes.length > 0) {
      throw new SetupKeyTakenError(
        baseKey,
        clashes,
        await suggestBaseKey(projectId, entry, options, baseKey, deps, tx),
      );
    }
    const now = deps.timeProvider.now();
    let setup: LibrarySetupEntity;
    try {
      setup = (await deps.setupRepo.insert(
        LibrarySetupEntity.create({
          projectId,
          key: baseKey,
          entryRef,
          versionSpec: packageInfo.version,
          resolvedVersion: packageInfo.version,
          options,
          createdByUserId: versionAuthorId(actorId),
          now,
        }),
        tx,
      )) as LibrarySetupEntity;
    } catch (error) {
      if (error instanceof Error && isUniqueViolation(error)) {
        throw new SetupKeyTakenError(
          baseKey,
          [
            {
              definitionKind: "setup",
              key: baseKey,
              owner: { kind: "setup", key: baseKey },
            },
          ],
          null,
        );
      }
      throw error;
    }

    const steps = [];
    for (const { body, entrypointJson } of stepBodies) {
      const step = await upsertStepDefinition(
        { ...body, entrypointJson, projectId, origin, setupId: setup.id },
        { ...deps, userAuthz, dbExecutor: tx },
      );
      steps.push({ key: step.key, id: step.id, version: step.version });
    }

    const provenance = actorProvenance(origin, actorId, {});
    let pipeline: InstallLibrarySetupResult["pipeline"] = null;
    if (built.pipeline) {
      const document = built.pipeline.document as unknown as AnyJsonObject;
      const handle = await deps.pipelineGraphRepo.insertHandle(
        PipelineGraphEntity.create({
          projectId,
          key: built.pipeline.key,
          name: built.pipeline.document.title ?? built.pipeline.key,
          currentVersionId: null,
          setupId: setup.id,
          createdAt: now,
          updatedAt: now,
        }),
        tx,
      );
      const published = await publishPipelineGraphVersion(
        handle,
        document,
        provenance,
        deps,
        tx,
      );
      if (!published.ok) throw published.error;
      pipeline = {
        id: published.value.handle.id,
        key: published.value.handle.key,
        versionId: published.value.version.id,
        version: published.value.version.version,
      };
    }

    let automation: InstallLibrarySetupResult["automation"] = null;
    if (built.automation) {
      const key = built.automation.key;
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
      const owned = await deps.automationRepo.update(
        locked.withSetupId(setup.id, now),
        tx,
      );
      const enabled = await enableAutomation(owned, actorId, deps, tx);
      if (!enabled.ok) throw enabled.error;
      const latest = published.value.automation.latestVersion;
      if (!latest) {
        throw new PersistenceError(`Automation '${key}' has no version after publishing it`);
      }
      automation = {
        id: enabled.value.id,
        key,
        versionId: latest.id,
        version: latest.version,
        enabled: enabled.value.enabled,
      };
    }

    await deps.setupRepo.addKeys(setup, buildKeys(built), now, tx);
    const keys = await deps.setupRepo.listKeys(setup.id, tx);
    return {
      setup: setupToContract(setup, keys, packageInfo.version),
      steps,
      pipeline,
      automation,
    };
  };

  const installed = dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
  if (installed.pipeline) {
    deps.analytics.capture(actorId, AnalyticsEvents.PipelineCreated, {
      project_id: projectId,
      pipeline_definition_id: installed.pipeline.id,
      via: "web",
    });
  }
  return installed;
};
