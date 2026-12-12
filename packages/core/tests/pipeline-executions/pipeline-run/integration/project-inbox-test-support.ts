/**
 * Seeds the pipeline waits the project inbox tests read: runs (with or
 * without a work item), wait visits and reply questions.
 */
import { eq } from "drizzle-orm";
import {
  createUuidV7,
  parseUuidV7,
  type UuidV7,
} from "@scarn/core/common/contracts/uuid-v7";
import type { createScarnTreaty } from "tests/treaty";
import { getDb } from "@/lib/db";
import {
  automations,
  nodeVisitQuestions,
  nodeVisits,
  pipelineGraphs,
  pipelineGraphVersions,
  pipelineRuns,
  workItemComments,
  workItems,
} from "@/lib/db/schema";
import { unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { seedWorkItem } from "tests/lib/db/seed-task-prerequisites";

export type InboxSession = Awaited<ReturnType<typeof createTestUserAndSession>>;

export const at = (minute: number) =>
  new Date(`2026-05-01T10:${String(minute).padStart(2, "0")}:00.000Z`);

const definitionJson = {
  nodes: {
    ask: { kind: "wait", for: "reply" },
    approve: {
      kind: "wait",
      for: "decision",
      title: "Ship it?",
      actions: [
        { key: "approve", label: "Approve" },
        { key: "reject", label: "Reject", body: "required" },
      ],
    },
  },
};

/** A project `owner` owns, with a fresh member who has read access. */
export const createInboxProject = async (
  apiClient: ReturnType<typeof createScarnTreaty>,
  owner: InboxSession,
) => {
  const projectId = parseUuidV7(
    (
      await unwrapAsync(
        apiClient.api.projects.post(
          {
            name: `Project Inbox ${crypto.randomUUID()}`,
            description: "Project for the inbox",
            gitUrl: "https://github.com/example/test-project.git",
          },
          { headers: { ...owner.authHeaders } },
        ),
      )
    ).id,
  );
  const member = await createTestUserAndSession({
    email: `project-inbox-member-${crypto.randomUUID()}@example.com`,
  });
  await unwrapAsync(
    apiClient.api
      .projects({ projectId })
      .members({ userId: member.userId })
      .role.put({ role: "read" }, { headers: { ...owner.authHeaders } }),
  );
  return { projectId, member };
};

/** A project automation last enabled by `enabledByUserId`. */
export const seedAutomation = async (
  projectId: UuidV7,
  enabledByUserId: string,
) => {
  const id = createUuidV7();
  await getDb()
    .insert(automations)
    .values({
      id,
      projectId,
      key: `inbox_auto_${crypto.randomUUID().slice(0, 8)}`,
      scope: "project",
      enabled: true,
      enabledByUserId: parseUuidV7(enabledByUserId),
    });
  return id;
};

export const seedRun = async (input: {
  projectId: UuidV7;
  createdByUserId: string | null;
  triggeredByUserId: string | null;
  status?: "active" | "waiting" | "succeeded";
  withoutWorkItem?: boolean;
  startedByAutomationId?: UuidV7;
}) => {
  const db = getDb();
  const workItemId = input.withoutWorkItem
    ? null
    : await seedWorkItem(input.projectId);
  if (workItemId && input.createdByUserId) {
    await db
      .update(workItems)
      .set({ createdByUserId: parseUuidV7(input.createdByUserId) })
      .where(eq(workItems.id, workItemId));
  }
  const pipelineGraphId = createUuidV7();
  const pipelineGraphVersionId = createUuidV7();
  await db.insert(pipelineGraphs).values({
    id: pipelineGraphId,
    projectId: input.projectId,
    key: `inbox_graph_${crypto.randomUUID()}`,
    name: "Review",
  });
  await db.insert(pipelineGraphVersions).values({
    id: pipelineGraphVersionId,
    pipelineGraphId,
    version: 1,
    definitionJson,
    schemaVersion: 1,
    contentHash: crypto.randomUUID(),
  });
  const runId = createUuidV7();
  await db.insert(pipelineRuns).values({
    id: runId,
    projectId: input.projectId,
    workItemId,
    pipelineGraphId,
    pipelineGraphVersionId,
    status: input.status ?? "waiting",
    inputJson: {},
    triggeredByUserId: input.triggeredByUserId
      ? parseUuidV7(input.triggeredByUserId)
      : null,
    startedByAutomationId: input.startedByAutomationId ?? null,
    createdAt: at(0),
  });
  return { workItemId, runId };
};

export const seedWaitVisit = async (
  runId: UuidV7,
  nodeId: string,
  minute: number,
) => {
  const id = createUuidV7();
  await getDb()
    .insert(nodeVisits)
    .values({
      id,
      pipelineRunId: runId,
      nodeId,
      nodeKind: "wait",
      transitionJson: { kind: "start", index: 0 },
      schemaVersion: 1,
      status: "waiting",
      inputJson: {},
      createdAt: at(minute),
    });
  return id;
};

export const seedQuestion = async (input: {
  projectId: UuidV7;
  workItemId: UuidV7 | null;
  runId: UuidV7;
  minute: number;
  status?: "open" | "answered";
}) => {
  const visitId = await seedWaitVisit(input.runId, "ask", input.minute);
  const commentId = input.workItemId === null ? null : createUuidV7();
  if (commentId !== null && input.workItemId !== null) {
    await getDb().insert(workItemComments).values({
      id: commentId,
      projectId: input.projectId,
      workItemId: input.workItemId,
      authorKind: "agent",
      body: "Which database?",
    });
  }
  const questionId = createUuidV7();
  await getDb()
    .insert(nodeVisitQuestions)
    .values({
      id: questionId,
      pipelineRunId: input.runId,
      visitId,
      commentId,
      body: "Which database?",
      status: input.status ?? "open",
      createdAt: at(input.minute),
    });
  return { visitId, commentId, questionId };
};
