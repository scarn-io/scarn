import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { conversations, taskRuns } from "@/lib/db/schema";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import {
  sendMessage,
  type SendMessageDeps,
} from "@/conversations/conversation/application/send-message";
import type { ActedOnTask } from "@/tasks/task/application/resume-task";
import type { DbExecutor } from "@/lib/db/db-executor";
import type { ResourceNotFoundError } from "@/lib/errors";
import type { Result } from "@/lib/result";
import { noopTaskOutcomePort } from "@/tasks/task/application/task-outcome-port";
import type { WorkNotifier } from "@/tasks/task-run/application/work-notifier";
import { recordingWorkNotifier } from "tests/tasks/task-run/recording-work-notifier";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { concurrentTest, unwrapAsync } from "tests/utils";
import { createHandOverHarness } from "./hand-over-test-support";

/**
 * A message to a paused Task's conversation queues its next turn on the
 * yielded run's work branch.
 */
describe("replying to a Task", () => {
  const {
    appContext,
    requireSetup,
    loadTask,
    messagesOf,
    handedOver,
    conversationRoutes,
  } = createHandOverHarness();

  const actAsOwner = async <I>(
    action: (
      input: I,
      deps: SendMessageDeps,
      tx: DbExecutor,
    ) => Promise<Result<ActedOnTask, ResourceNotFoundError>>,
    input: I,
    workNotifier: WorkNotifier = appContext.workNotifier,
  ) => {
    const userAuthz = appContext.createUserAuthorizationService(
      requireSetup().ownerId,
    );
    return await getDb().transaction((tx) =>
      action(
        input,
        {
          ...appContext,
          userAuthz,
          taskOutcomePort: noopTaskOutcomePort,
          workNotifier,
        },
        tx,
      ),
    );
  };

  const runsOf = async (taskId: UuidV7) =>
    (
      await getDb().select().from(taskRuns).where(eq(taskRuns.taskId, taskId))
    ).sort(
      (left, right) => left.turn - right.turn || left.attempt - right.attempt,
    );

  const conversationOf = async (conversationId: UuidV7) =>
    (
      await getDb()
        .select()
        .from(conversations)
        .where(eq(conversations.id, conversationId))
    )[0];

  concurrentTest(
    "a reply posts the message and queues a continuation on the yielded work branch",
    async () => {
      const { taskId, conversationId } = await handedOver();

      await actAsOwner(sendMessage, { conversationId, body: "v2, please." });

      expect((await loadTask(taskId))?.status).toBe("queued");
      expect(await runsOf(taskId)).toMatchObject([
        { turn: 1, attempt: 1, status: "yielded" },
        {
          turn: 2,
          attempt: 1,
          status: "queued",
          baseBranch: "scarn/hand-over-1",
        },
      ]);
      expect(
        (await messagesOf(conversationId)).map((each) => [
          each.authorKind,
          each.body,
        ]),
      ).toEqual([
        ["agent", "v1 or v2?"],
        ["person", "v2, please."],
      ]);
      expect((await conversationOf(conversationId))?.status).toBe("queued");
    },
  );

  concurrentTest(
    "a reply that queues a continuation tells the notifier the Task's project",
    async () => {
      const { conversationId } = await handedOver();
      const { workNotifier, enqueued } = recordingWorkNotifier();

      await actAsOwner(
        sendMessage,
        { conversationId, body: "v2, please." },
        workNotifier,
      );

      expect(enqueued).toEqual([requireSetup().projectId]);
    },
  );

  concurrentTest(
    "a second reply joins the pending turn without another run",
    async () => {
      const { taskId, conversationId } = await handedOver();
      const reply = (body: string) =>
        unwrapAsync(
          conversationRoutes(conversationId).messages.post(
            { body },
            { headers: requireSetup().headers },
          ),
        );

      await reply("v2.");
      const second = await reply("And keep v1 working.");

      expect(second.status).toBe("queued");
      expect(await runsOf(taskId)).toHaveLength(2);
    },
  );

  concurrentTest(
    "a person without access to the project can't reply",
    async () => {
      const { taskId, conversationId } = await handedOver();
      const stranger = await createTestUserAndSession({
        email: `stranger-${crypto.randomUUID()}@example.com`,
      });

      const refused = await conversationRoutes(conversationId).messages.post(
        { body: "Hi" },
        { headers: stranger.authHeaders },
      );

      expect(refused.status).toBe(403);
      expect((await loadTask(taskId))?.status).toBe("waiting_for_person");
    },
  );
});
