import { createHash } from "node:crypto";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { CoreValidationError } from "@scarn/core/lib/errors";
import { Result } from "@scarn/core/lib/result";
import { canonicalJson } from "@scarn/core/lib/canonical-json";
import type { TimeProvider } from "@scarn/core/lib/time-provider";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { StepDefinitionRepo } from "@scarn/core/pipeline-definitions/step-definition/application/step-definition-repo";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { PipelineGraphVersionEntity } from "@scarn/core/pipeline-definitions/pipeline-graph/domain/pipeline-graph-version-entity";
import {
  automationDocumentSchema,
  schedulesOf,
  validateAutomation,
  type AutomationCatalog,
  type AutomationDocument,
} from "@scarn/shared-core/automations";
import type { JsonSchema } from "@scarn/shared-core/pipelines";
import { formatValidationError } from "@scarn/shared-core/pipelines";
import {
  publishAutomationInputSchema,
  type PublishAutomationInput,
  type PublishAutomationResult,
} from "../contracts/automation-contracts";
import { AutomationVersionEntity } from "../domain/automation-version-entity";
import type { SetupRepo } from "@scarn/core/pipeline-definitions/setup/application/setup-repo";
import {
  assertDirectWriteAllowed,
  takesOverSetupKeys,
} from "@scarn/core/pipeline-definitions/setup/application/take-over-setup-key";
import { takeOverAutomation } from "./take-over-automation";
import type { AutomationRepo } from "./automation-repo";
import type { AutomationScheduleRepo } from "./automation-schedule-repo";
import type { AutomationEventRuleRepo } from "./automation-event-rule-repo";
import {
  noWorkItemPipelineGrantWarnings,
  scheduledStepGrantErrors,
} from "./no-work-item-target-grants";
import {
  slackMentionChannelFilterWarnings,
  integrationRuleWarnings,
  type IntegrationRuleCheckDeps,
} from "./integration-rule-checks";
import type { ConcurrencyGroupRepo } from "@scarn/core/pipeline-definitions/concurrency-group/application/concurrency-group-repo";
import {
  actorProvenance,
  versionProvenance,
  type VersionOriginInput,
  type VersionProvenanceInput,
} from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import { automationToContract } from "./automation-contract-mapper";
import { lockOrCreateAutomation } from "./lock-or-create-automation";
import {
  checkRuleConcurrencyGroups,
  checkScheduleLimit,
  syncAutomationSchedules,
  syncAutomationEventRules,
} from "./automation-schedules";

export { lockOrCreateAutomation };

export type PublishAutomationDeps = IntegrationRuleCheckDeps & {
  automationRepo: AutomationRepo;
  automationScheduleRepo: AutomationScheduleRepo;
  automationEventRuleRepo: AutomationEventRuleRepo;
  concurrencyGroupRepo: ConcurrencyGroupRepo;
  stepDefinitionRepo: StepDefinitionRepo;
  pipelineGraphRepo: PipelineGraphRepo;
  timeProvider: TimeProvider;
};

/** What validating an automation document reads. */
export type PrepareAutomationVersionDeps = IntegrationRuleCheckDeps & {
  automationRepo: Pick<AutomationRepo, "scopesByKey">;
  concurrencyGroupRepo: Pick<ConcurrencyGroupRepo, "findNamedForShare">;
  stepDefinitionRepo: Pick<
    StepDefinitionRepo,
    "listLatestActiveByKeys" | "loadMany"
  >;
  pipelineGraphRepo: Pick<PipelineGraphRepo, "findHandleByKey" | "load">;
};

/** sha256 of the canonical document. */
export const hashAutomationDocument = (document: AutomationDocument): string =>
  createHash("sha256").update(canonicalJson(document)).digest("hex");

const targetKeysOf = (document: AnyJsonObject) => {
  const parsed = automationDocumentSchema.safeParse(document);
  const targets = parsed.success
    ? parsed.data.rules.flatMap((rule) => [
        ...rule.next.routes,
        ...(rule.next.otherwise ? [rule.next.otherwise] : []),
      ])
    : [];
  const keysOf = (kind: "step" | "pipeline") => [
    ...new Set(
      targets.flatMap((target) => (target.kind === kind ? [target.to] : [])),
    ),
  ];
  return { steps: keysOf("step"), pipelines: keysOf("pipeline") };
};

/**
 * The pipelines (among `keys`) that are unarchived and have an active
 * version, with that version.
 */
const activePipelineVersions = async (
  projectId: UuidV7,
  keys: readonly string[],
  pipelineGraphRepo: PrepareAutomationVersionDeps["pipelineGraphRepo"],
  tx: DbExecutor,
): Promise<Map<string, PipelineGraphVersionEntity>> => {
  const handles = await Promise.all(
    keys.map((key) => pipelineGraphRepo.findHandleByKey(projectId, key, tx)),
  );
  const loaded = await Promise.all(
    handles.flatMap((handle) =>
      handle && !handle.isArchived && handle.currentVersionId !== null
        ? [pipelineGraphRepo.load(handle.id, tx)]
        : [],
    ),
  );
  return new Map(
    loaded.flatMap((graph) =>
      graph?.currentVersion
        ? [[graph.handle.key, graph.currentVersion] as const]
        : [],
    ),
  );
};

/** A valid document, and what publishing it should tell the author. */
type Validated = { document: AutomationDocument; warnings: string[] };

/**
 * Versions to validate against instead of the latest active ones: a builder
 * draft's own steps and pipeline (ADR 0029).
 */
export type AutomationTargetOverrides = {
  steps?: readonly StepDefinitionEntity[] | undefined;
  pipelines?: ReadonlyMap<string, PipelineGraphVersionEntity> | undefined;
};

const validate = async (
  projectId: UuidV7,
  key: string,
  document: AnyJsonObject,
  deps: PrepareAutomationVersionDeps,
  tx: DbExecutor,
  overrides: AutomationTargetOverrides,
): Promise<Result<Validated, CoreValidationError>> => {
  const keys = targetKeysOf(document);
  const stepOverrides = (overrides.steps ?? []).filter((step) =>
    keys.steps.includes(step.key),
  );
  const stepDefinitions = [
    ...stepOverrides,
    ...(await deps.stepDefinitionRepo.listLatestActiveByKeys(
      projectId,
      keys.steps.filter(
        (stepKey) => !stepOverrides.some((step) => step.key === stepKey),
      ),
      tx,
    )),
  ];
  const steps: AutomationCatalog["steps"] = Object.fromEntries(
    stepDefinitions.map((step) => [
      step.key,
      { inputSchema: step.inputSchemaJson },
    ]),
  );
  const automations = await deps.automationRepo.scopesByKey(projectId, tx);
  const scope = automationDocumentSchema.safeParse(document).data?.scope;
  if (scope !== undefined) {
    automations.set(key, scope);
  }
  const pipelineVersions = await activePipelineVersions(
    projectId,
    keys.pipelines.filter(
      (pipelineKey) => !overrides.pipelines?.has(pipelineKey),
    ),
    deps.pipelineGraphRepo,
    tx,
  );
  for (const [pipelineKey, version] of overrides.pipelines ?? []) {
    if (keys.pipelines.includes(pipelineKey)) {
      pipelineVersions.set(pipelineKey, version);
    }
  }
  const validation = validateAutomation(document, {
    steps,
    pipelines: new Map<string, JsonSchema | undefined>(
      [...pipelineVersions].map(([pipelineKey, version]) => [
        pipelineKey,
        version.definitionJson.inputSchema,
      ]),
    ),
    automations,
  });
  if (!validation.ok) {
    return Result.err(
      new CoreValidationError(
        `Automation document is invalid:\n${validation.errors.map(formatValidationError).join("\n")}`,
        "AUTOMATION_DOCUMENT_INVALID",
        { errors: validation.errors },
      ),
    );
  }
  if (validation.document.key !== key) {
    return Result.err(
      new CoreValidationError(
        `Automation document key '${validation.document.key}' does not match automation '${key}'`,
        "AUTOMATION_DOCUMENT_KEY_MISMATCH",
      ),
    );
  }
  const grantErrors = scheduledStepGrantErrors(
    validation.document,
    new Map(stepDefinitions.map((step) => [step.key, step.grants])),
  );
  if (grantErrors.length > 0) {
    return Result.err(
      new CoreValidationError(
        `Automation document is invalid:\n${grantErrors.map(formatValidationError).join("\n")}`,
        "AUTOMATION_DOCUMENT_INVALID",
        { errors: grantErrors },
      ),
    );
  }
  return Result.ok({
    document: validation.document,
    warnings: [
      ...(await integrationRuleWarnings(
        projectId,
        validation.document,
        deps,
        tx,
      )),
      ...(await noWorkItemPipelineGrantWarnings(
        validation.document,
        pipelineVersions,
        deps,
        tx,
      )),
      ...slackMentionChannelFilterWarnings(validation.document),
    ],
  });
};

/** A valid automation document ready to store as a version. */
export type PreparedAutomationVersion = Validated & { contentHash: string };

/**
 * Validates `document` as publishing does, against the latest active
 * targets or `overrides`, and checks its schedules' and event rules' named
 * concurrency groups exist. Writes nothing.
 */
export const prepareAutomationVersion = async (
  projectId: UuidV7,
  key: string,
  document: AnyJsonObject,
  deps: PrepareAutomationVersionDeps,
  tx: DbExecutor,
  overrides: AutomationTargetOverrides = {},
): Promise<Result<PreparedAutomationVersion, CoreValidationError>> => {
  const validated = await validate(
    projectId,
    key,
    document,
    deps,
    tx,
    overrides,
  );
  if (!validated.ok) {
    return validated;
  }
  const groupError = await checkRuleConcurrencyGroups(
    projectId,
    validated.value.document,
    deps.concurrencyGroupRepo,
    tx,
  );
  if (groupError) {
    return Result.err(groupError);
  }
  return Result.ok({
    ...validated.value,
    contentHash: hashAutomationDocument(validated.value.document),
  });
};

/** A published automation document, before any push takeover is told. */
export type PublishedAutomationDocument = Omit<
  PublishAutomationResult,
  "takenOverFrom"
>;

/**
 * Validates `document` and stores it as the automation's next version,
 * creating the automation on its first publish. When the document matches
 * the latest version, nothing is written; an unreadable latest version
 * matches nothing, so publishing replaces it. An automation's scope can't
 * change once published. Its `schedule` rules are synced to
 * `automation_schedules` (see `automation-schedules.ts`), and an enabled
 * automation can't take the project over its schedule limit. Must run
 * inside the caller's transaction.
 */
export const publishAutomationDocument = async (
  projectId: UuidV7,
  key: string,
  document: AnyJsonObject,
  provenance: VersionProvenanceInput,
  deps: PublishAutomationDeps,
  tx: DbExecutor,
): Promise<Result<PublishedAutomationDocument, CoreValidationError>> => {
  const prepared = await prepareAutomationVersion(
    projectId,
    key,
    document,
    deps,
    tx,
  );
  if (!prepared.ok) {
    return prepared;
  }
  const { document: validDocument, warnings, contentHash } = prepared.value;
  const automation = await lockOrCreateAutomation(projectId, validDocument, deps, tx);
  if (automation.scope !== validDocument.scope) {
    return Result.err(
      new CoreValidationError(
        `Automation '${key}' is a ${automation.scope} automation; its scope can't change to ${validDocument.scope}`,
        "AUTOMATION_SCOPE_CHANGED",
      ),
    );
  }
  const latest = await deps.automationRepo.loadLatestActiveVersionIfReadable(
    automation.id,
    tx,
  );
  if (latest?.contentHash === contentHash) {
    return Result.ok({
      published: false,
      warnings,
      automation: automationToContract({ automation, latestVersion: latest }),
    });
  }
  if (automation.enabled) {
    const overLimit = await checkScheduleLimit(
      automation,
      schedulesOf(validDocument).length,
      deps.automationScheduleRepo,
      tx,
    );
    if (overLimit) {
      return Result.err(overLimit);
    }
  }
  const now = deps.timeProvider.now();
  await syncAutomationSchedules(automation, validDocument, now, deps, tx);
  await syncAutomationEventRules(automation, validDocument, now, deps, tx);
  const latestNumber = await deps.automationRepo.loadLatestVersionNumber(
    automation.id,
    tx,
  );
  const version = await deps.automationRepo.insertVersion(
    AutomationVersionEntity.create({
      automationId: automation.id,
      version: latestNumber + 1,
      document: validDocument,
      schemaVersion: validDocument.schemaVersion,
      contentHash,
      publishedAt: now,
      ...versionProvenance(provenance),
    }),
    tx,
  );
  const updated = await deps.automationRepo.update(
    automation.withTitle(validDocument.title ?? null, now),
    tx,
  );
  return Result.ok({
    published: true,
    warnings,
    automation: automationToContract({
      automation: updated,
      latestVersion: version,
    }),
  });
};

/**
 * `PUT /projects/:projectId/automations/:key`: publish a document as the
 * automation's next version. A push of a setup-owned automation takes it
 * over (`takenOverFrom`, setups-and-library decision 17), even when the
 * document is unchanged; any other origin is refused (409
 * `DEFINITION_OWNED_BY_SETUP`). Enabling and disabling it is not.
 */
export const publishAutomation = async (
  input: PublishAutomationInput & Pick<VersionOriginInput, "origin">,
  {
    userAuthz,
    dbExecutor,
    ...deps
  }: PublishAutomationDeps & {
    userAuthz: UserAuthorizationService;
    setupRepo: SetupRepo;
    dbExecutor?: DbExecutor | undefined;
  },
): Promise<Result<PublishAutomationResult, CoreValidationError>> => {
  const parsed = publishAutomationInputSchema.parse(input);
  await userAuthz.requireProjectPermission({
    projectId: parsed.projectId,
    permission: "pipelines:write",
    dbExecutor,
  });
  const run = async (
    tx: DbExecutor,
  ): Promise<Result<PublishAutomationResult, CoreValidationError>> => {
    const ref = { definitionKind: "automation", key: parsed.key } as const;
    await assertDirectWriteAllowed(parsed.projectId, ref, input.origin, deps, tx);
    const published = await publishAutomationDocument(
      parsed.projectId,
      parsed.key,
      parsed.document,
      actorProvenance(input.origin, userAuthz.actorId, parsed),
      deps,
      tx,
    );
    if (!published.ok) return published;
    const takenOverFrom = takesOverSetupKeys(input.origin)
      ? await takeOverAutomation(parsed.projectId, parsed.key, deps, tx)
      : null;
    return Result.ok({ ...published.value, takenOverFrom });
  };
  return dbExecutor
    ? await dbExecutor.transaction(run)
    : await getDb().transaction(run);
};

