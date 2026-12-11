import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { createScarnTreaty } from "tests/treaty";
import { createAppContext } from "@/lib/di";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import {
  createInboxProject,
  seedQuestion,
  seedRun,
  seedWaitVisit,
  type InboxSession,
} from "./project-inbox-test-support";

/** The inbox's waits on pipeline runs started without a work item. */
describe("project inbox: runs without a work item", () => {
  let apiClient: ReturnType<typeof createScarnTreaty>;
  let owner: InboxSession | undefined;

  beforeAll(async () => {
    apiClient = createScarnTreaty(createApp(createAppContext()));
    owner = await createTestUserAndSession({
      email: `project-inbox-no-work-item-${crypto.randomUUID()}@example.com`,
    });
  });

  const requireOwner = () => {
    if (!owner) throw new Error("Expected setup to complete");
    return owner;
  };

  const createProject = () => createInboxProject(apiClient, requireOwner());

  const inbox = (projectId: UuidV7) =>
    apiClient.api.projects({ projectId }).inbox;

  concurrentTest(
    "lists the waits of runs with and without a work item",
    async () => {
      const { userId } = requireOwner();
      const { projectId } = await createProject();
      const onWorkItem = await seedRun({
        projectId,
        createdByUserId: null,
        triggeredByUserId: userId,
      });
      const withComment = await seedQuestion({
        projectId,
        workItemId: onWorkItem.workItemId,
        runId: onWorkItem.runId,
        minute: 1,
      });
      const bare = await seedRun({
        projectId,
        createdByUserId: null,
        triggeredByUserId: userId,
        withoutWorkItem: true,
      });
      const withoutComment = await seedQuestion({
        projectId,
        workItemId: null,
        runId: bare.runId,
        minute: 2,
      });
      const bareDecisionId = await seedWaitVisit(bare.runId, "approve", 3);

      const { waits } = await unwrapAsync(
        inbox(projectId).waits.get({
          headers: { ...requireOwner().authHeaders },
        }),
      );

      expect(waits.map((wait) => [wait.kind, wait.visitId])).toEqual([
        ["decision", bareDecisionId],
        ["reply", withoutComment.visitId],
        ["reply", withComment.visitId],
      ]);
      const [decision, bareReply, reply] = waits;
      expect(decision).toMatchObject({
        kind: "decision",
        pipelineExecutionId: bare.runId,
        workItem: null,
        waitingOn: [{ userId }],
      });
      expect(bareReply).toMatchObject({
        kind: "reply",
        questionId: withoutComment.questionId,
        commentId: null,
        body: "Which database?",
        pipelineExecutionId: bare.runId,
        workItem: null,
        waitingOn: [{ userId }],
      });
      expect(reply).toMatchObject({
        kind: "reply",
        questionId: withComment.questionId,
        commentId: withComment.commentId,
        workItem: { id: onWorkItem.workItemId },
      });
      expect(
        await unwrapAsync(
          inbox(projectId).summary.get({
            headers: { ...requireOwner().authHeaders },
          }),
        ),
      ).toMatchObject({ pipelineWaitsOnMe: 3 });
    },
  );
});
