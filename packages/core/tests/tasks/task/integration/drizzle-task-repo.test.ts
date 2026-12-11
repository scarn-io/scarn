import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { ConversationEntity } from "@/conversations/conversation/domain/conversation-entity";
import { DrizzleConversationRepo } from "@/conversations/conversation/infra/drizzle-conversation-repo";
import { getDb } from "@/lib/db";
import {
  pipelineGraphs,
  pipelineGraphVersions,
  pipelineRuns,
  projectIntegrations,
  projects,
  tasks,
} from "@/lib/db/schema";
import { CoreValidationError } from "@/lib/errors";
import { TaskEntity } from "@/tasks/task/domain/task-entity";
import { DrizzleTaskRepo } from "@/tasks/task/infra/drizzle-task-repo";
import { DrizzleTaskRunRepo } from "@/tasks/task-run/infra/drizzle-task-run-repo";
import { expectPgError } from "tests/lib/db/orchestration-schema-test-support";
import {
  agentTaskInstructionColumns,
  seedWorkItem,
} from "tests/lib/db/seed-task-prerequisites";
import { concurrentTest, fixedTimeProvider } from "tests/utils";

const NOW = new Date("2026-11-10T12:00:00.000Z");
const COMMIT = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const taskRepo = new DrizzleTaskRepo();
const taskRunRepo = new DrizzleTaskRunRepo(fixedTimeProvider(NOW));
const conversationRepo = new DrizzleConversationRepo();

const seedProject = async (): Promise<UuidV7> => {
  const projectId = createUuidV7();
  await getDb()
    .insert(projects)
    .values({
      id: projectId,
      name: "Task repo test project",
      slug: `task-repo-${crypto.randomUUID()}`,
      gitUrl: "https://github.com/example/test-project.git",
      createdByUserId: createUuidV7(),
      orgId: createUuidV7(),
    });
  return projectId;
};

const seedIntegration = async (projectId: UuidV7): Promise<UuidV7> => {
  const id = createUuidV7();
  await getDb()
    .insert(projectIntegrations)
    .values({
      id,
      projectId,
      kind: "github_token",
      installationId: null,
      externalScopeJson: { repos: [] },
      schemaVersion: 1,
    });
  return id;
};

const seedDetachedRun = async (projectId: UuidV7): Promise<UuidV7> => {
  const pipelineGraphId = createUuidV7();
  const pipelineGraphVersionId = createUuidV7();
  const runId = createUuidV7();
  await getDb()
    .insert(pipelineGraphs)
    .values({
      id: pipelineGraphId,
      projectId,
      key: `task_repo_${crypto.randomUUID()}`,
      name: "Task repo pipeline",
    });
  await getDb().insert(pipelineGraphVersions).values({
    id: pipelineGraphVersionId,
    pipelineGraphId,
    version: 1,
    definitionJson: {},
    schemaVersion: 1,
    contentHash: crypto.randomUUID(),
  });
  await getDb().insert(pipelineRuns).values({
    id: runId,
    projectId,
    workItemId: null,
    pipelineGraphId,
    pipelineGraphVersionId,
    status: "active",
    inputJson: {},
  });
  return runId;
};

const seedChatTask = async () => {
  const projectId = await seedProject();
  const conversation = await conversationRepo.create(
    ConversationEntity.start({ projectId, workItemId: null, now: NOW }),
  );
  const task = await taskRepo.create(
    TaskEntity.create({
      projectId,
      workItemId: null,
      conversationId: conversation.id,
      ...agentTaskInstructionColumns,
      status: "queued",
      createdAt: NOW,
    }),
  );
  return { projectId, conversation, task };
};

describe("DrizzleTaskRepo, a Task without a work item", () => {
  concurrentTest(
    "persists and reloads with its conversation and no work item",
    async () => {
      const { conversation, task } = await seedChatTask();

      const reloaded = await taskRepo.load(task.id);

      expect(reloaded?.workItemId).toBeNull();
      expect(reloaded?.conversationId).toBe(conversation.id);
    },
  );

  concurrentTest(
    "its runs persist and reload with no work item and their base commit",
    async () => {
      const { task } = await seedChatTask();
      const created = await taskRunRepo.create(
        task.startRun({
          status: "queued",
          baseBranch: "main",
          baseCommit: COMMIT,
          now: NOW,
        }),
      );

      const reloaded = await taskRunRepo.load(created.id);

      expect(reloaded?.workItemId).toBeNull();
      expect(reloaded?.baseBranch).toBe("main");
      expect(reloaded?.baseCommit).toBe(COMMIT);
    },
  );

  concurrentTest(
    "the database rejects a Task with no work item, conversation, schedule, integration or run",
    async () => {
      const projectId = await seedProject();

      await expectPgError(
        () =>
          getDb()
            .insert(tasks)
            .values({
              id: createUuidV7(),
              projectId,
              workItemId: null,
              conversationId: null,
              ...agentTaskInstructionColumns,
              status: "queued",
              schemaVersion: 1,
            }),
        { code: "23514", constraint: "tasks_owner_check" },
      );
    },
  );

  concurrentTest("a Task needs an owner to be created", () => {
    expect(() =>
      TaskEntity.create({
        projectId: createUuidV7(),
        workItemId: null,
        ...agentTaskInstructionColumns,
        status: "queued",
        createdAt: NOW,
      }),
    ).toThrow(CoreValidationError);
  });

  concurrentTest(
    "a pipeline run alone owns a step Task, which goes with the run",
    async () => {
      const projectId = await seedProject();
      const pipelineRunId = await seedDetachedRun(projectId);
      const task = await taskRepo.create(
        TaskEntity.create({
          projectId,
          workItemId: null,
          pipelineRunId,
          ...agentTaskInstructionColumns,
          status: "queued",
          createdAt: NOW,
        }),
      );

      const reloaded = await taskRepo.load(task.id);
      expect(reloaded?.workItemId).toBeNull();
      expect(reloaded?.pipelineRunId).toBe(pipelineRunId);

      await getDb()
        .delete(pipelineRuns)
        .where(eq(pipelineRuns.id, pipelineRunId));

      expect(await taskRepo.load(task.id)).toBeNull();
    },
  );

  concurrentTest(
    "an integration alone owns a Task, which reloads with no starting user",
    async () => {
      const projectId = await seedProject();
      const integrationId = await seedIntegration(projectId);
      const id = createUuidV7();
      await getDb()
        .insert(tasks)
        .values({
          id,
          projectId,
          workItemId: null,
          conversationId: null,
          startedByIntegrationId: integrationId,
          ...agentTaskInstructionColumns,
          status: "queued",
          schemaVersion: 1,
        });

      const reloaded = await taskRepo.load(id);

      expect(reloaded?.startedByUserId).toBeNull();
      expect(reloaded?.startedByIntegrationId).toBe(integrationId);
    },
  );

  concurrentTest(
    "a chat started by an integration round-trips its starter",
    async () => {
      const projectId = await seedProject();
      const integrationId = await seedIntegration(projectId);
      const conversation = await conversationRepo.create(
        ConversationEntity.start({ projectId, workItemId: null, now: NOW }),
      );
      const task = await taskRepo.create(
        TaskEntity.create({
          projectId,
          workItemId: null,
          conversationId: conversation.id,
          startedByIntegrationId: integrationId,
          ...agentTaskInstructionColumns,
          status: "queued",
          createdAt: NOW,
        }),
      );

      const reloaded = await taskRepo.load(task.id);

      expect(reloaded?.startedByUserId).toBeNull();
      expect(reloaded?.startedByIntegrationId).toBe(integrationId);
    },
  );
});

describe("DrizzleTaskRepo, a Task's grants and held changes", () => {
  concurrentTest(
    "saved grants and held work item changes round-trip",
    async () => {
      const projectId = await seedProject();
      const workItemId = await seedWorkItem(projectId);
      const created = await taskRepo.create(
        TaskEntity.create({
          projectId,
          workItemId,
          ...agentTaskInstructionColumns,
          status: "queued",
          startedByUserId: createUuidV7(),
          maxTurns: 2,
          createdAt: NOW,
        }),
      );
      const later = new Date(NOW.getTime() + 60_000);

      const saved = await taskRepo.save(
        created
          .withGrants(
            [
              {
                resource: "workItem",
                action: "label",
                scope: "self",
                labels: ["triaged"],
              },
            ],
            later,
          )
          .holdWorkItemChanges(
            [{ kind: "comment", workItemId, body: "On it." }],
            later,
          ),
      );
      const reloaded = await taskRepo.load(created.id);

      expect(created.grantRequests).toBe(true);
      for (const task of [saved, reloaded]) {
        expect(task?.grantRequests).toBe(true);
        expect(task?.grants).toEqual([
          { resource: "workItem", action: "read", scope: "self" },
          {
            resource: "workItem",
            action: "label",
            scope: "self",
            labels: ["triaged"],
          },
        ]);
        expect(task?.heldWorkItemChanges).toEqual([
          { kind: "comment", workItemId, body: "On it." },
        ]);
      }

      await taskRepo.save(saved.clearHeldWorkItemChanges(later));
      expect((await taskRepo.load(created.id))?.heldWorkItemChanges).toEqual(
        [],
      );
    },
  );
});

describe("DrizzleTaskRepo loadProjectId", () => {
  concurrentTest("returns the Task's project", async () => {
    const { projectId, task } = await seedChatTask();

    expect(await taskRepo.loadProjectId(task.id)).toBe(projectId);
  });

  concurrentTest("returns null for an unknown Task", async () => {
    expect(await taskRepo.loadProjectId(createUuidV7())).toBeNull();
  });
});
