import { vi } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  pipelineGraphs,
  pipelineGraphVersions,
  pipelineGraphVersionSteps,
  projects,
  taskRuns,
} from "@/lib/db/schema";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";
import type { EnvironmentContentInput } from "@/pipeline-definitions/environment/contracts/environment-format";
import { listEnvironmentOverview } from "@/pipeline-definitions/environment/application/list-environment-overview";
import type { EnvironmentOverviewContract } from "@/pipeline-definitions/environment/contracts/environment-contracts";
import { EnvironmentEntity } from "@/pipeline-definitions/environment/domain/environment-entity";
import { EnvironmentVersionEntity } from "@/pipeline-definitions/environment/domain/environment-version-entity";
import { DrizzleEnvironmentRepo } from "@/pipeline-definitions/environment/infra/drizzle-environment-repo";
import { StepDefinitionEntity } from "@/pipeline-definitions/step-definition/domain/step-definition-entity";
import { DrizzleStepDefinitionRepo } from "@/pipeline-definitions/step-definition/infra/drizzle-step-definition-repo";
import { TaskExecutionConfigEntity } from "@/tasks/task-execution-config/domain/task-execution-config-entity";
import { DrizzleTaskExecutionConfigRepo } from "@/tasks/task-execution-config/infra/drizzle-task-execution-config-repo";
import { DrizzleUsernameReader } from "@/organizations/organization/infra/drizzle-username-reader";
import {
  insertStoredTask,
  seedStoredTaskOwners,
  storedTaskFixtures,
  type StoredTaskOwners,
} from "../../../tasks/task/integration/stored-task-fixtures";

/** Seeding and calling helpers for `environment-overview.test.ts`. */
export const NOW = new Date("2026-12-20T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
export const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * DAY_MS);

export const environmentRepo = new DrizzleEnvironmentRepo();
const stepDefinitionRepo = new DrizzleStepDefinitionRepo();
const taskExecutionConfigRepo = new DrizzleTaskExecutionConfigRepo();
const userId = createUuidV7();

/** An authz that grants everything, with the spy its permission checks go through. */
export const fakeAuthz = () => {
  const requireProjectPermission = vi.fn(() =>
    Promise.resolve({
      orgId: createUuidV7(),
      membership: null,
      isPublicNonMemberGrant: false,
    }),
  );
  const userAuthz: UserAuthorizationService = {
    actorId: userId,
    hasProjectPermission: () => Promise.resolve(false),
    requireProjectMember: () =>
      Promise.reject(new Error("requireProjectMember is not used here")),
    requirePermissionOnProject: () => {
      throw new Error("requirePermissionOnProject is not used here");
    },
    requireProjectPermission,
  };
  return { userAuthz, requireProjectPermission };
};

export const overview = async (
  projectId: UuidV7,
  { userAuthz } = fakeAuthz(),
) =>
  await listEnvironmentOverview(
    { projectId },
    {
      userAuthz,
      environmentRepo,
      usernameReader: new DrizzleUsernameReader(),
      timeProvider: { now: () => NOW, nowIso: () => NOW.toISOString() },
    },
  );

export const entryNamed = (
  entries: readonly EnvironmentOverviewContract[],
  name: string,
) => {
  const entry = entries.find((candidate) => candidate.name === name);
  if (!entry) {
    throw new Error(`no overview entry for ${name}`);
  }
  return entry;
};

/** A project of its own, removed (with everything in it) after `run`. */
export const withProject = async (
  run: (owners: StoredTaskOwners) => Promise<void>,
) => {
  const owners = await seedStoredTaskOwners();
  try {
    await run(owners);
  } finally {
    await getDb()
      .delete(taskRuns)
      .where(eq(taskRuns.projectId, owners.projectId));
    await getDb()
      .delete(pipelineGraphs)
      .where(eq(pipelineGraphs.projectId, owners.projectId));
    await getDb().delete(projects).where(eq(projects.id, owners.projectId));
  }
};

export const publish = async (
  projectId: UuidV7,
  name: string,
  content: EnvironmentContentInput = { description: name },
) => {
  const now = new Date();
  return await getDb().transaction(async (tx) => {
    const locked = await environmentRepo.lockOrCreate(
      EnvironmentEntity.create({ projectId, name, now }),
      tx,
    );
    const version = await environmentRepo.insertVersion(
      EnvironmentVersionEntity.create({
        environmentId: locked.id,
        version: locked.nextVersion,
        content,
        createdByUserId: userId,
        createdAt: now,
      }),
      tx,
    );
    const environment = await environmentRepo.save(
      locked.publishVersion(version.version, now),
      tx,
    );
    return { environment, versionId: version.id };
  });
};

type RunSeed = {
  environmentVersionId: UuidV7 | null;
  createdAt?: Date;
  status?: "running" | "succeeded" | "failed";
  /** Start time in ms; omitted for a run that never reported one. */
  startMs?: number;
  leaseExpiresAt?: Date;
};

export const insertRun = async (owners: StoredTaskOwners, seed: RunSeed) => {
  const taskId = await insertStoredTask(owners, storedTaskFixtures.agent, {
    status: seed.status ?? "succeeded",
  });
  const createdAt = seed.createdAt ?? daysAgo(1);
  const claimedAt = new Date(createdAt.getTime() + 1_000);
  const running = (seed.status ?? "succeeded") === "running";
  await getDb()
    .insert(taskRuns)
    .values({
      id: createUuidV7(),
      taskId,
      turn: 1,
      attempt: 1,
      projectId: owners.projectId,
      workItemId: owners.workItemId,
      status: seed.status ?? "succeeded",
      environmentVersionId: seed.environmentVersionId,
      claimedAt: running ? claimedAt : null,
      runtimeReadyAt:
        seed.startMs === undefined
          ? null
          : new Date(claimedAt.getTime() + seed.startMs),
      runtimeStartMs: seed.startMs ?? null,
      leaseExpiresAt: seed.leaseExpiresAt ?? null,
      createdAt,
    });
};

export const createStep = async (
  projectId: UuidV7,
  key: string,
  environment: { kind: "named"; name: string } | null,
  status: "active" | "archived" | "draft" = "active",
) => {
  const config = await taskExecutionConfigRepo.findOrCreate(
    TaskExecutionConfigEntity.create({
      projectId,
      content: { environment, git: null, mcp: null, healthChecks: null },
    }),
  );
  const step = await stepDefinitionRepo.create(
    StepDefinitionEntity.create({
      projectId,
      key,
      name: key,
      prompt: "Do the thing",
      version: 1,
      kind: "user_defined",
      inputSchemaJson: { type: "object" },
      resultSchemaJson: { type: "object" },
      taskExecutionConfigId: config.id,
      status,
    }),
  );
  return step.id;
};

/** A pipeline whose current version pins `pins`; its older version pins `historicalPins`. */
export const createPipeline = async (
  projectId: UuidV7,
  name: string,
  pins: readonly UuidV7[],
  options: { archived?: boolean; historicalPins?: readonly UuidV7[] } = {},
) => {
  const id = createUuidV7();
  const currentVersionId = createUuidV7();
  await getDb()
    .insert(pipelineGraphs)
    .values({
      id,
      projectId,
      key: `pipeline-${crypto.randomUUID()}`,
      name,
      currentVersionId,
      archivedAt: options.archived ? new Date() : null,
    });
  const versions = [
    { id: currentVersionId, version: 2, pins },
    { id: createUuidV7(), version: 1, pins: options.historicalPins ?? [] },
  ];
  for (const version of versions) {
    await getDb().insert(pipelineGraphVersions).values({
      id: version.id,
      pipelineGraphId: id,
      version: version.version,
      definitionJson: {},
      schemaVersion: 1,
      contentHash: version.id,
    });
    if (version.pins.length > 0) {
      await getDb()
        .insert(pipelineGraphVersionSteps)
        .values(
          version.pins.map((stepDefinitionId, index) => ({
            pipelineGraphVersionId: version.id,
            stepKey: `step-${String(index)}`,
            stepDefinitionId,
          })),
        );
    }
  }
  return id;
};
