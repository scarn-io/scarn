import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { VersionOrigin } from "@scarn/core/pipeline-definitions/builder/domain/version-origin";
import type { DbExecutor } from "@scarn/core/lib/db/db-executor";
import {
  automationVersions,
  builderDraftSteps,
  builderDrafts,
  machines,
  pipelineGraphVersionSteps,
  pipelineGraphVersions,
  stepDefinitions,
  taskRuns,
} from "@scarn/core/lib/db/schema";
import { readMachineRow } from "@scarn/core/machines/machine/infra/drizzle-machine-repo";
import { automationVersionFromRow } from "@scarn/core/pipeline-definitions/automation/infra/drizzle-automation-repo";
import { pipelineGraphVersionFromRow } from "@scarn/core/pipeline-definitions/pipeline-graph/infra/drizzle-pipeline-graph-version-repo";
import { stepDefinitionFromRow } from "@scarn/core/pipeline-definitions/step-definition/infra/drizzle-step-definition-repo";
import type {
  BuilderDraftHeader,
  BuilderDraftIds,
  BuilderDraftRecord,
  BuilderDraftRepo,
} from "../application/builder-draft-repo";

type BuilderDraftRow = typeof builderDrafts.$inferSelect;

const draftHeaderFromRow = (row: BuilderDraftRow): BuilderDraftHeader => ({
  id: parseUuidV7(row.id),
  builderSessionId: parseUuidV7(row.builderSessionId),
  number: row.number,
  savedByTaskRunId:
    row.savedByTaskRunId === null ? null : parseUuidV7(row.savedByTaskRunId),
  savedAt: row.savedAt,
  createdAt: row.createdAt,
});

const documentRef = (versionId: string | null, base: number | null) =>
  versionId === null ? null : { versionId: parseUuidV7(versionId), base };

/**
 * Reads and writes a builder session's versions. Deleting goes pipeline
 * versions first: a draft pipeline version pins draft step versions, and
 * `pipeline_graph_version_steps` restricts deleting a pinned step version.
 */
export class DrizzleBuilderDraftRepo implements BuilderDraftRepo {
  private async withSteps(
    row: BuilderDraftRow | undefined,
    dbExecutor: DbExecutor,
  ): Promise<BuilderDraftRecord | null> {
    if (!row) {
      return null;
    }
    const steps = await dbExecutor
      .select()
      .from(builderDraftSteps)
      .where(eq(builderDraftSteps.builderDraftId, row.id))
      .orderBy(asc(builderDraftSteps.stepKey));
    return {
      ...draftHeaderFromRow(row),
      steps: steps.map((step) => ({
        key: step.stepKey,
        stepDefinitionId: parseUuidV7(step.stepDefinitionId),
        base: step.base,
      })),
      pipeline: documentRef(row.pipelineGraphVersionId, row.pipelineBase),
      automation: documentRef(row.automationVersionId, row.automationBase),
    };
  }

  async findLatestDraft(builderSessionId: UuidV7, dbExecutor: DbExecutor) {
    const [row] = await dbExecutor
      .select()
      .from(builderDrafts)
      .where(eq(builderDrafts.builderSessionId, builderSessionId))
      .orderBy(desc(builderDrafts.number))
      .limit(1);
    return await this.withSteps(row, dbExecutor);
  }

  async findDraft(
    builderSessionId: UuidV7,
    number: number,
    dbExecutor: DbExecutor,
  ) {
    const [row] = await dbExecutor
      .select()
      .from(builderDrafts)
      .where(
        and(
          eq(builderDrafts.builderSessionId, builderSessionId),
          eq(builderDrafts.number, number),
        ),
      )
      .limit(1);
    return await this.withSteps(row, dbExecutor);
  }

  async listDrafts(builderSessionId: UuidV7, dbExecutor: DbExecutor) {
    const rows = await dbExecutor
      .select()
      .from(builderDrafts)
      .where(eq(builderDrafts.builderSessionId, builderSessionId))
      .orderBy(asc(builderDrafts.number));
    return rows.map(draftHeaderFromRow);
  }

  async insertDraft(draft: BuilderDraftRecord, dbExecutor: DbExecutor) {
    await dbExecutor.insert(builderDrafts).values({
      id: draft.id,
      builderSessionId: draft.builderSessionId,
      number: draft.number,
      savedByTaskRunId: draft.savedByTaskRunId,
      pipelineGraphVersionId: draft.pipeline?.versionId ?? null,
      pipelineBase: draft.pipeline?.base ?? null,
      automationVersionId: draft.automation?.versionId ?? null,
      automationBase: draft.automation?.base ?? null,
      savedAt: draft.savedAt,
      createdAt: draft.createdAt,
    });
    if (draft.steps.length > 0) {
      await dbExecutor.insert(builderDraftSteps).values(
        draft.steps.map((step) => ({
          builderDraftId: draft.id,
          stepKey: step.key,
          stepDefinitionId: step.stepDefinitionId,
          base: step.base,
        })),
      );
    }
  }

  async markDraftSaved(draftId: UuidV7, savedAt: Date, dbExecutor: DbExecutor) {
    await dbExecutor
      .update(builderDrafts)
      .set({ savedAt })
      .where(eq(builderDrafts.id, draftId));
  }

  async loadDraftVersions(draft: BuilderDraftRecord, dbExecutor: DbExecutor) {
    const stepRows =
      draft.steps.length === 0
        ? []
        : await dbExecutor
            .select()
            .from(stepDefinitions)
            .where(
              inArray(
                stepDefinitions.id,
                draft.steps.map((step) => step.stepDefinitionId),
              ),
            );
    const stepsById = new Map(
      stepRows.map((row) => [row.id, stepDefinitionFromRow(row)] as const),
    );
    const pipeline = draft.pipeline
      ? await this.loadPipelineVersion(draft.pipeline.versionId, dbExecutor)
      : null;
    const [automationRow] = draft.automation
      ? await dbExecutor
          .select()
          .from(automationVersions)
          .where(eq(automationVersions.id, draft.automation.versionId))
          .limit(1)
      : [];
    return {
      steps: draft.steps.flatMap((step) => {
        const entity = stepsById.get(step.stepDefinitionId);
        return entity ? [entity] : [];
      }),
      pipeline,
      automation: automationRow ? automationVersionFromRow(automationRow) : null,
    };
  }

  async findDrafter(taskRunId: UuidV7, dbExecutor: DbExecutor) {
    const [row] = await dbExecutor
      .select({ machine: machines })
      .from(taskRuns)
      .innerJoin(
        machines,
        and(
          eq(machines.userId, taskRuns.claimedByUserId),
          eq(machines.machineId, taskRuns.claimedByMachineId),
        ),
      )
      .where(eq(taskRuns.id, taskRunId))
      .limit(1);
    if (!row) {
      return null;
    }
    const read = readMachineRow(row.machine);
    return read.success
      ? {
          machineName: read.value.name,
          providerIds: read.value.providers.ids,
          defaultModel: read.value.providers.defaultModel,
        }
      : { machineName: row.machine.name, providerIds: [], defaultModel: null };
  }

  private async loadPipelineVersion(id: UuidV7, dbExecutor: DbExecutor) {
    const [row] = await dbExecutor
      .select()
      .from(pipelineGraphVersions)
      .where(eq(pipelineGraphVersions.id, id))
      .limit(1);
    return row ? await this.withPinnedSteps(row, dbExecutor) : null;
  }

  private async withPinnedSteps(
    row: typeof pipelineGraphVersions.$inferSelect,
    dbExecutor: DbExecutor,
  ) {
    const steps = await dbExecutor
      .select()
      .from(pipelineGraphVersionSteps)
      .where(eq(pipelineGraphVersionSteps.pipelineGraphVersionId, row.id));
    return pipelineGraphVersionFromRow(
      row,
      steps.map((step) => ({
        stepKey: step.stepKey,
        stepDefinitionId: parseUuidV7(step.stepDefinitionId),
      })),
    );
  }

  async findLatestPipelineVersion(
    builderSessionId: UuidV7,
    dbExecutor: DbExecutor,
    pipelineGraphId?: UuidV7,
  ) {
    const [row] = await dbExecutor
      .select()
      .from(pipelineGraphVersions)
      .where(
        and(
          eq(pipelineGraphVersions.builderSessionId, builderSessionId),
          pipelineGraphId === undefined
            ? undefined
            : eq(pipelineGraphVersions.pipelineGraphId, pipelineGraphId),
        ),
      )
      .orderBy(desc(pipelineGraphVersions.id))
      .limit(1);
    return row ? await this.withPinnedSteps(row, dbExecutor) : null;
  }

  async findLatestAutomationVersion(
    builderSessionId: UuidV7,
    dbExecutor: DbExecutor,
    automationId?: UuidV7,
  ) {
    const [row] = await dbExecutor
      .select()
      .from(automationVersions)
      .where(
        and(
          eq(automationVersions.builderSessionId, builderSessionId),
          automationId === undefined
            ? undefined
            : eq(automationVersions.automationId, automationId),
        ),
      )
      .orderBy(desc(automationVersions.id))
      .limit(1);
    return row ? automationVersionFromRow(row) : null;
  }

  async listLatestSteps(builderSessionId: UuidV7, dbExecutor: DbExecutor) {
    const rows = await dbExecutor
      .selectDistinctOn([stepDefinitions.key])
      .from(stepDefinitions)
      .where(eq(stepDefinitions.builderSessionId, builderSessionId))
      .orderBy(stepDefinitions.key, desc(stepDefinitions.version));
    return rows.map(stepDefinitionFromRow);
  }

  async activate(
    { stepIds, pipelineVersionIds, automationVersionIds }: BuilderDraftIds,
    dbExecutor: DbExecutor,
    {
      setupId = null,
      origin = null,
    }: { setupId?: UuidV7 | null; origin?: VersionOrigin | null } = {},
  ) {
    const withOrigin = origin === null ? {} : { origin };
    if (stepIds.length > 0) {
      await dbExecutor
        .update(stepDefinitions)
        .set({
          status: "active",
          updatedAt: new Date(),
          ...(setupId === null ? {} : { setupId }),
          ...withOrigin,
        })
        .where(
          and(
            inArray(stepDefinitions.id, [...stepIds]),
            eq(stepDefinitions.status, "draft"),
          ),
        );
    }
    if (pipelineVersionIds.length > 0) {
      await dbExecutor
        .update(pipelineGraphVersions)
        .set({ status: "active", ...withOrigin })
        .where(
          and(
            inArray(pipelineGraphVersions.id, [...pipelineVersionIds]),
            eq(pipelineGraphVersions.status, "draft"),
          ),
        );
    }
    if (automationVersionIds.length > 0) {
      await dbExecutor
        .update(automationVersions)
        .set({ status: "active", ...withOrigin })
        .where(
          and(
            inArray(automationVersions.id, [...automationVersionIds]),
            eq(automationVersions.status, "draft"),
          ),
        );
    }
  }

  async deleteBySession(builderSessionId: UuidV7, dbExecutor: DbExecutor) {
    await dbExecutor
      .delete(builderDrafts)
      .where(eq(builderDrafts.builderSessionId, builderSessionId));
    await dbExecutor
      .delete(pipelineGraphVersions)
      .where(
        and(
          eq(pipelineGraphVersions.builderSessionId, builderSessionId),
          eq(pipelineGraphVersions.status, "draft"),
        ),
      );
    await dbExecutor
      .delete(automationVersions)
      .where(
        and(
          eq(automationVersions.builderSessionId, builderSessionId),
          eq(automationVersions.status, "draft"),
        ),
      );
    await dbExecutor
      .delete(stepDefinitions)
      .where(
        and(
          eq(stepDefinitions.builderSessionId, builderSessionId),
          eq(stepDefinitions.status, "draft"),
        ),
      );
  }
}
