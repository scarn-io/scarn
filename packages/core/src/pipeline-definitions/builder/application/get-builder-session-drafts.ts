import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import { repoConfigInputSchema } from "@scarn/core/common/contracts/repo-config";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import { ResourceNotFoundError } from "@scarn/core/lib/errors";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import type { TaskExecutionConfigRepo } from "@scarn/core/tasks/task-execution-config/application/task-execution-config-repo";
import type { TaskRepo } from "@scarn/core/tasks/task/application/task-repo";
import type { PipelineGraphRepo } from "@scarn/core/pipeline-definitions/pipeline-graph/application/pipeline-graph-repo";
import type { StepDefinitionEntity } from "@scarn/core/pipeline-definitions/step-definition/domain/step-definition-entity";
import {
  builderDraftParamsSchema,
  builderSessionInputSchema,
  type BuilderDraft,
  type BuilderDraftInput,
  type BuilderDraftLibraryPick,
  type BuilderDraftSummary,
  type BuilderSessionDrafts,
  type BuilderSessionInput,
  type BuilderStepDefinitionContract,
} from "../contracts/builder-bundle-contracts";
import type {
  BuilderDraftRecord,
  BuilderDraftRepo,
  BuilderDrafter,
} from "./builder-draft-repo";
import { requireBuilderSession } from "./builder-session";
import type {
  BuilderLibraryPick,
  BuilderLibraryPickRepo,
} from "./builder-library-pick-repo";

const toLibraryPick = (pick: BuilderLibraryPick): BuilderDraftLibraryPick => ({
  entryRef: pick.entryRef,
  resolvedVersion: pick.resolvedVersion,
  options: pick.options,
  baseKey: pick.baseKey,
});

/** The library pick that saved each draft, by draft id: the newest when several did. */
const picksByDraft = async (
  sessionId: UuidV7,
  deps: GetBuilderSessionDraftsDeps,
  dbExecutor: DbExecutor,
): Promise<Map<UuidV7, BuilderDraftLibraryPick>> => {
  const picks = await deps.builderLibraryPickRepo.listBySession(
    sessionId,
    dbExecutor,
  );
  const byDraft = new Map<UuidV7, BuilderDraftLibraryPick>();
  for (const pick of picks) {
    if (!byDraft.has(pick.builderDraftId)) {
      byDraft.set(pick.builderDraftId, toLibraryPick(pick));
    }
  }
  return byDraft;
};

export type GetBuilderSessionDraftsDeps = {
  taskRepo: Pick<TaskRepo, "findLatestByConversationId">;
  builderDraftRepo: Pick<
    BuilderDraftRepo,
    | "findLatestDraft"
    | "findDraft"
    | "listDrafts"
    | "loadDraftVersions"
    | "findDrafter"
  >;
  builderLibraryPickRepo: Pick<BuilderLibraryPickRepo, "listBySession">;
  pipelineGraphRepo: Pick<PipelineGraphRepo, "loadHandle">;
  taskExecutionConfigRepo: Pick<TaskExecutionConfigRepo, "loadMany">;
};

type ReadDeps = GetBuilderSessionDraftsDeps & {
  userAuthz: UserAuthorizationService;
  dbExecutor?: DbExecutor | undefined;
};

/**
 * The AI provider a machine works with: its default model's provider, else
 * its only provider; null when it can't be told.
 */
const providerOf = (drafter: BuilderDrafter): string | null => {
  const fromModel = drafter.defaultModel?.split("/")[0];
  if (fromModel) return fromModel;
  return drafter.providerIds.length === 1
    ? (drafter.providerIds[0] ?? null)
    : null;
};

/** A step version as a bundle step, the shape `POST …/drafts` takes. */
const bundleStep = async (
  step: StepDefinitionEntity,
  base: number | null,
  deps: GetBuilderSessionDraftsDeps,
  dbExecutor: DbExecutor,
): Promise<BuilderStepDefinitionContract & { base: number | null }> => {
  const [config] =
    step.taskExecutionConfigId === null
      ? []
      : await deps.taskExecutionConfigRepo.loadMany(
          [step.taskExecutionConfigId],
          dbExecutor,
        );
  const repo = repoConfigInputSchema.safeParse(config?.git ?? undefined);
  return {
    key: step.key,
    name: step.name,
    description: step.description ?? step.name,
    prompt: step.prompt ?? "",
    version: step.version,
    kind: "user_defined",
    inputSchemaJson: step.inputSchemaJson,
    resultSchemaJson: step.resultSchemaJson,
    errors: [...step.errors],
    retry: step.retry.map((entry) => ({
      on: [...entry.on],
      maxAttempts: entry.maxAttempts,
    })),
    grants: [...step.grants],
    maxTurns: step.maxTurns,
    grantRequests: step.grantRequests,
    ...(step.saveOutputs.length === 0
      ? {}
      : { saveOutputs: step.saveOutputs.map((rule) => ({ ...rule })) }),
    status: "active",
    ...(repo.success ? { repo: repo.data } : {}),
    base,
  };
};

/** The draft with everything it holds, as `GET …/drafts/latest` returns it. */
const toBuilderDraft = async (
  draft: BuilderDraftRecord,
  deps: GetBuilderSessionDraftsDeps,
  dbExecutor: DbExecutor,
): Promise<BuilderDraft> => {
  const versions = await deps.builderDraftRepo.loadDraftVersions(
    draft,
    dbExecutor,
  );
  const stepsById = new Map(versions.steps.map((step) => [step.id, step]));
  const steps = draft.steps.flatMap((ref) => {
    const entity = stepsById.get(ref.stepDefinitionId);
    return entity ? [{ ref, entity }] : [];
  });
  const handle = versions.pipeline
    ? await deps.pipelineGraphRepo.loadHandle(
        versions.pipeline.pipelineGraphId,
        dbExecutor,
      )
    : null;
  const drafter = draft.savedByTaskRunId
    ? await deps.builderDraftRepo.findDrafter(
        draft.savedByTaskRunId,
        dbExecutor,
      )
    : null;
  const pipeline = versions.pipeline && handle ? versions.pipeline : null;
  const { automation } = versions;
  return {
    number: draft.number,
    savedByTaskRunId: draft.savedByTaskRunId,
    createdAt: draft.createdAt.toISOString(),
    saved: draft.savedAt !== null,
    machineName: drafter?.machineName ?? null,
    provider: drafter ? providerOf(drafter) : null,
    libraryPick:
      (await picksByDraft(draft.builderSessionId, deps, dbExecutor)).get(
        draft.id,
      ) ?? null,
    bundle: {
      steps: await Promise.all(
        steps.map(({ ref, entity }) =>
          bundleStep(entity, ref.base, deps, dbExecutor),
        ),
      ),
      pipeline:
        pipeline && draft.pipeline
          ? {
              base: draft.pipeline.base,
              document: pipeline.definitionJson as unknown as AnyJsonObject,
            }
          : null,
      automation:
        automation && draft.automation
          ? {
              base: draft.automation.base,
              document: automation.document as unknown as AnyJsonObject,
            }
          : null,
    },
    versions: {
      steps: steps.map(({ entity }) => ({
        key: entity.key,
        id: entity.id,
        version: entity.version,
        status: entity.status === "active" ? "active" : "draft",
      })),
      pipeline:
        pipeline && handle
          ? {
              id: handle.id,
              key: handle.key,
              versionId: pipeline.id,
              version: pipeline.version,
              status: pipeline.status,
            }
          : null,
      automation: automation
        ? {
            id: automation.automationId,
            key: automation.document.key,
            versionId: automation.id,
            version: automation.version,
            status: automation.status,
          }
        : null,
    },
  };
};

/** Checks the caller and the session, then reads, without locking anything. */
const readSession = async <T>(
  projectId: UuidV7,
  sessionId: UuidV7,
  { userAuthz, dbExecutor, ...deps }: ReadDeps,
  read: (db: DbExecutor) => Promise<T>,
): Promise<T> => {
  await userAuthz.requireProjectPermission({
    projectId,
    permission: "pipelines:write",
    dbExecutor,
  });
  const db = dbExecutor ?? getDb();
  await requireBuilderSession(projectId, sessionId, deps, db);
  return await read(db);
};

/**
 * `GET /projects/:projectId/builder/sessions/:sessionId/drafts/latest`: the
 * session's latest draft with everything it holds (ADR 0029 decision 21),
 * null before its first. Needs `pipelines:write`; a session that isn't a
 * designer chat of the project is not found.
 */
export const getBuilderSessionDrafts = async (
  input: BuilderSessionInput,
  deps: ReadDeps,
): Promise<BuilderSessionDrafts> => {
  const { projectId, sessionId } = builderSessionInputSchema.parse(input);
  return await readSession(projectId, sessionId, deps, async (db) => {
    const draft = await deps.builderDraftRepo.findLatestDraft(sessionId, db);
    return { draft: draft ? await toBuilderDraft(draft, deps, db) : null };
  });
};

/**
 * `GET /projects/:projectId/builder/sessions/:sessionId/drafts`: the
 * session's drafts, oldest first, without what they hold.
 */
export const listBuilderDrafts = async (
  input: BuilderSessionInput,
  deps: ReadDeps,
): Promise<BuilderDraftSummary[]> => {
  const { projectId, sessionId } = builderSessionInputSchema.parse(input);
  return await readSession(projectId, sessionId, deps, async (db) => {
    const picks = await picksByDraft(sessionId, deps, db);
    return (await deps.builderDraftRepo.listDrafts(sessionId, db)).map(
      (draft) => ({
        number: draft.number,
        savedByTaskRunId: draft.savedByTaskRunId,
        createdAt: draft.createdAt.toISOString(),
        saved: draft.savedAt !== null,
        libraryPick: picks.get(draft.id) ?? null,
      }),
    );
  });
};

/**
 * `GET /projects/:projectId/builder/sessions/:sessionId/drafts/:number`: one
 * draft of the session, as `getBuilderSessionDrafts` returns the latest.
 */
export const getBuilderDraft = async (
  input: BuilderDraftInput,
  deps: ReadDeps,
): Promise<BuilderDraft> => {
  const { projectId, sessionId, number } =
    builderDraftParamsSchema.parse(input);
  return await readSession(projectId, sessionId, deps, async (db) => {
    const draft = await deps.builderDraftRepo.findDraft(sessionId, number, db);
    if (!draft) {
      throw new ResourceNotFoundError("Builder draft", String(number));
    }
    return await toBuilderDraft(draft, deps, db);
  });
};
