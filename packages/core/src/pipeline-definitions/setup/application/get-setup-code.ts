import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import {
  loadStepDefinitionContracts,
  type StepDefinitionContractDeps,
} from "@scarn/core/pipeline-definitions/step-definition/application/load-step-definition-contracts";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { AutomationRepo } from "@scarn/core/pipeline-definitions/automation/application/automation-repo";
import {
  RenderError,
  renderCustomSetup,
  renderLibrarySetup,
} from "@scarn/shared-core/render";
import type { PipelineDocument } from "@scarn/shared-core/pipelines";
import type { AutomationDocument } from "@scarn/shared-core/automations";
import type { SetupCodeContract } from "../contracts/setup-contracts";
import type { SetupEntity } from "../domain/setup-entity";
import type { SetupDefinitionKind } from "../contracts/setup-terms";
import {
  SetupNotRenderableError,
  SetupNothingToRenderError,
} from "../domain/setup-code-errors";
import { stepDefinitionToUpsertBody } from "./setup-render-input";
import type { SetupRepo } from "./setup-repo";

type Deps = StepDefinitionContractDeps & {
  userAuthz: UserAuthorizationService;
  setupRepo: SetupRepo;
  stepDefinitionRepo: StepDefinitionRepo;
  pipelineGraphRepo: PipelineGraphRepo;
  automationRepo: AutomationRepo;
  dbExecutor?: DbExecutor | undefined;
};

const loadPipeline = async (
  projectId: UuidV7,
  key: string,
  deps: Deps,
): Promise<PipelineDocument | null> => {
  const handle = await deps.pipelineGraphRepo.findHandleByKey(
    projectId,
    key,
    deps.dbExecutor,
  );
  if (handle === null || handle.isArchived) return null;
  const resolved = await deps.pipelineGraphRepo.load(
    handle.id,
    deps.dbExecutor,
  );
  return resolved?.currentVersion?.definitionJson ?? null;
};

const loadAutomation = async (
  projectId: UuidV7,
  key: string,
  deps: Deps,
): Promise<AutomationDocument | null> => {
  const automation = await deps.automationRepo.findByKey(
    projectId,
    key,
    deps.dbExecutor,
  );
  if (automation === null) return null;
  const latest = await deps.automationRepo.loadLatestActiveVersion(
    automation.id,
    deps.dbExecutor,
  );
  return latest?.document ?? null;
};

const single = <T>(
  setup: SetupEntity,
  kind: SetupDefinitionKind,
  found: readonly T[],
): T | null => {
  if (found.length > 1) {
    throw new SetupNotRenderableError(
      setup,
      `it owns ${String(found.length)} ${kind}s; a setup's code holds one.`,
    );
  }
  return found[0] ?? null;
};

/** The definitions the setup still owns, as a custom setup renders them. */
const renderOwned = async (
  setup: SetupEntity,
  deps: Deps,
): Promise<SetupCodeContract> => {
  const owned = (
    await deps.setupRepo.listKeys(setup.id, deps.dbExecutor)
  ).filter((key) => key.ownedUntil === null);
  const keysOf = (kind: SetupDefinitionKind) =>
    owned.filter((key) => key.definitionKind === kind).map((key) => key.key);

  const stepKeys = keysOf("step");
  const steps =
    stepKeys.length === 0
      ? []
      : await loadStepDefinitionContracts(
          await deps.stepDefinitionRepo.listLatestActiveByKeys(
            setup.projectId,
            stepKeys,
            deps.dbExecutor,
          ),
          deps,
          deps.dbExecutor,
        );
  const pipelines = (
    await Promise.all(
      keysOf("pipeline").map((key) => loadPipeline(setup.projectId, key, deps)),
    )
  ).filter((document) => document !== null);
  const automations = (
    await Promise.all(
      keysOf("automation").map((key) =>
        loadAutomation(setup.projectId, key, deps),
      ),
    )
  ).filter((document) => document !== null);

  return renderCustomSetup({
    baseKey: setup.key,
    steps: [...steps]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map(stepDefinitionToUpsertBody),
    pipeline: single(setup, "pipeline", pipelines),
    automation: single(setup, "automation", automations),
  });
};

/**
 * `GET /projects/:projectId/setups/:setupId/code`: the setup as SDK code, the
 * files that graduating it by hand would push. An active library setup is
 * its library entry built from its options; a custom or graduating setup is
 * the definitions it still owns, written out. A graduated or uninstalled
 * setup owns nothing: 409 `SETUP_NOTHING_TO_RENDER`.
 */
export const getSetupCode = async (
  input: { projectId: UuidV7; setupId: UuidV7 },
  deps: Deps,
): Promise<SetupCodeContract> => {
  await deps.userAuthz.requireProjectPermission({
    projectId: input.projectId,
    permission: "executions:read",
    dbExecutor: deps.dbExecutor,
  });
  const setup = await deps.setupRepo.findById(
    input.projectId,
    input.setupId,
    deps.dbExecutor,
  );
  if (!setup) {
    throw new ResourceNotFoundError("Setup", input.setupId);
  }
  if (setup.archivedAt !== null || setup.state === "graduated") {
    throw new SetupNothingToRenderError(setup);
  }

  try {
    if (setup.kind === "library" && setup.state === "active") {
      return renderLibrarySetup({
        entryRef: setup.entryRef,
        resolvedVersion: setup.resolvedVersion,
        baseKey: setup.key,
        options: setup.options,
      });
    }
    return await renderOwned(setup, deps);
  } catch (error) {
    if (error instanceof RenderError) {
      throw new SetupNotRenderableError(setup, error.message);
    }
    throw error;
  }
};
