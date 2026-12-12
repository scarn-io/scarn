import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { AnyJsonValue } from "@scarn/core/common/contracts/json";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import {
  buildLibraryEntry,
  type LibraryBuild,
  type LibraryEntry,
} from "@scarn/sdk/library";
import type { SetupKeyClash } from "../domain/setup-install-errors";
import type { SetupKeyRef, SetupRepo } from "./setup-repo";

export type SetupKeyClashDeps = {
  setupRepo: SetupRepo;
  stepDefinitionRepo: StepDefinitionRepo;
  pipelineGraphRepo: PipelineGraphRepo;
  automationRepo: AutomationRepo;
};

/** How many `<base>-<n>` candidates to try for a suggested base key. */
const SUGGESTION_ATTEMPTS = 20;

/** Every key a build would write, steps first, as the setup records them. */
export const buildKeys = (build: LibraryBuild): SetupKeyRef[] => [
  ...build.steps.map((step) => ({
    definitionKind: "step" as const,
    key: step.key,
  })),
  ...(build.pipeline
    ? [{ definitionKind: "pipeline" as const, key: build.pipeline.key }]
    : []),
  ...(build.automation
    ? [{ definitionKind: "automation" as const, key: build.automation.key }]
    : []),
];

/** Whether the project already uses `ref`: a live step version, an unarchived pipeline, or any automation. */
const keyInUse = async (
  projectId: UuidV7,
  ref: SetupKeyRef,
  deps: SetupKeyClashDeps,
  tx: DbExecutor,
): Promise<boolean> => {
  switch (ref.definitionKind) {
    case "step": {
      const [latest] = await deps.stepDefinitionRepo.listByKey(
        projectId,
        ref.key,
        tx,
      );
      return latest !== undefined && latest.status !== "archived";
    }
    case "pipeline": {
      const handle = await deps.pipelineGraphRepo.findHandleByKey(
        projectId,
        ref.key,
        tx,
      );
      return handle !== null && !handle.isArchived;
    }
    case "automation":
      return (
        (await deps.automationRepo.findByKey(projectId, ref.key, tx)) !== null
      );
  }
};

/**
 * The keys of `build` (and `baseKey` itself, as a setup) the project already
 * uses, each with its owner: the live setup that owns it, else git.
 */
export const findClashes = async (
  projectId: UuidV7,
  baseKey: string,
  build: LibraryBuild,
  deps: SetupKeyClashDeps,
  tx: DbExecutor,
): Promise<SetupKeyClash[]> => {
  const keys = buildKeys(build);
  const used: SetupKeyRef[] = [];
  for (const ref of keys) {
    if (await keyInUse(projectId, ref, deps, tx)) used.push(ref);
  }
  const owners = await deps.setupRepo.findLiveOwnersOfKeys(projectId, used, tx);
  const clashes: SetupKeyClash[] = used.map((ref) => {
    const owner = owners.find(
      (each) => each.definitionKind === ref.definitionKind && each.key === ref.key,
    );
    return {
      ...ref,
      owner: owner ? { kind: "setup", key: owner.setup.key } : { kind: "git" },
    };
  });
  const setup = await deps.setupRepo.findLiveByKey(projectId, baseKey, tx);
  return setup
    ? [
        {
          definitionKind: "setup",
          key: baseKey,
          owner: { kind: "setup", key: setup.key },
        },
        ...clashes,
      ]
    : clashes;
};

/**
 * Whether `ref` has a live definition: an active step version, a pipeline
 * with a current version, or an automation with an active version. A
 * builder draft alone doesn't use a key.
 */
const keyLive = async (
  projectId: UuidV7,
  ref: SetupKeyRef,
  deps: SetupKeyClashDeps,
  tx: DbExecutor,
): Promise<boolean> => {
  switch (ref.definitionKind) {
    case "step": {
      const [active] = await deps.stepDefinitionRepo.listLatestActiveByKeys(
        projectId,
        [ref.key],
        tx,
      );
      return active !== undefined;
    }
    case "pipeline": {
      const handle = await deps.pipelineGraphRepo.findHandleByKey(
        projectId,
        ref.key,
        tx,
      );
      return handle !== null && !handle.isArchived && handle.currentVersionId !== null;
    }
    case "automation": {
      const automation = await deps.automationRepo.findByKey(
        projectId,
        ref.key,
        tx,
      );
      return (
        automation !== null &&
        (await deps.automationRepo.loadLatestActiveVersion(automation.id, tx)) !==
          null
      );
    }
  }
};

/**
 * The keys a builder session's Save would make a custom setup's that it
 * can't take (decision 35): live keys git owns, and keys another live setup
 * owns. Keys `setupId` (the session's own setup) owns aren't clashes.
 * `baseKey` taken by another live setup is a clash too.
 */
export const findSaveClashes = async (
  projectId: UuidV7,
  baseKey: string,
  keys: readonly SetupKeyRef[],
  setupId: UuidV7 | null,
  deps: SetupKeyClashDeps,
  tx: DbExecutor,
): Promise<SetupKeyClash[]> => {
  const owners = await deps.setupRepo.findLiveOwnersOfKeys(projectId, keys, tx);
  const clashes: SetupKeyClash[] = [];
  for (const ref of keys) {
    const owner = owners.find(
      (each) => each.definitionKind === ref.definitionKind && each.key === ref.key,
    );
    if (owner) {
      if (owner.setup.id !== setupId) {
        clashes.push({ ...ref, owner: { kind: "setup", key: owner.setup.key } });
      }
    } else if (await keyLive(projectId, ref, deps, tx)) {
      clashes.push({ ...ref, owner: { kind: "git" } });
    }
  }
  const setup = await deps.setupRepo.findLiveByKey(projectId, baseKey, tx);
  return setup && setup.id !== setupId
    ? [
        {
          definitionKind: "setup",
          key: baseKey,
          owner: { kind: "setup", key: setup.key },
        },
        ...clashes,
      ]
    : clashes;
};

/** The first `<baseKey>-<n>` whose build clashes with nothing, or null. */
export const suggestBaseKey = async (
  projectId: UuidV7,
  entry: LibraryEntry,
  options: AnyJsonValue,
  baseKey: string,
  deps: SetupKeyClashDeps,
  tx: DbExecutor,
): Promise<string | null> => {
  for (let n = 2; n < 2 + SUGGESTION_ATTEMPTS; n++) {
    const candidate = `${baseKey}-${String(n)}`;
    let build: LibraryBuild;
    try {
      build = buildLibraryEntry(entry, { options, baseKey: candidate });
    } catch {
      continue;
    }
    const clashes = await findClashes(projectId, candidate, build, deps, tx);
    if (clashes.length === 0) return candidate;
  }
  return null;
};
