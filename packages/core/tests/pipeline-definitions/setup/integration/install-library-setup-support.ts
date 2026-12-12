import { count, eq, inArray } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import {
  automations,
  automationVersions,
  pipelineGraphs,
  pipelineGraphVersions,
  setupKeys,
  setups,
  stepDefinitions,
} from "@/lib/db/schema";
import { DrizzleSetupRepo } from "@/pipeline-definitions/setup/infra/drizzle-setup-repo";

/** A setup repo whose `addKeys`, the last write of an install, fails. */
export class FailingAddKeysSetupRepo extends DrizzleSetupRepo {
  override addKeys(): Promise<void> {
    return Promise.reject(new Error("addKeys failed"));
  }
}

const one = async (query: Promise<{ value: number }[]>) =>
  (await query)[0]?.value ?? 0;

/** How many rows `projectId` has in every table an install writes. */
export const installRowCounts = async (projectId: UuidV7) => {
  const db = getDb();
  const automationIds = (
    await db
      .select({ id: automations.id })
      .from(automations)
      .where(eq(automations.projectId, projectId))
  ).map((row) => row.id);
  const pipelineIds = (
    await db
      .select({ id: pipelineGraphs.id })
      .from(pipelineGraphs)
      .where(eq(pipelineGraphs.projectId, projectId))
  ).map((row) => row.id);
  return {
    steps: await one(
      db
        .select({ value: count() })
        .from(stepDefinitions)
        .where(eq(stepDefinitions.projectId, projectId)),
    ),
    pipelines: pipelineIds.length,
    pipelineVersions:
      pipelineIds.length === 0
        ? 0
        : await one(
            db
              .select({ value: count() })
              .from(pipelineGraphVersions)
              .where(inArray(pipelineGraphVersions.pipelineGraphId, pipelineIds)),
          ),
    automations: automationIds.length,
    automationVersions:
      automationIds.length === 0
        ? 0
        : await one(
            db
              .select({ value: count() })
              .from(automationVersions)
              .where(inArray(automationVersions.automationId, automationIds)),
          ),
    setups: await one(
      db
        .select({ value: count() })
        .from(setups)
        .where(eq(setups.projectId, projectId)),
    ),
    setupKeys: await one(
      db
        .select({ value: count() })
        .from(setupKeys)
        .where(eq(setupKeys.projectId, projectId)),
    ),
  };
};
