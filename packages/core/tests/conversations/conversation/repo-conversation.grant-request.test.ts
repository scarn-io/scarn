/**
 * DB-backed coverage for a chat asking for the repo grant (decisions 10 and
 * 11 of `docs/plans/github-app-repo-access.md`): the request ends the turn,
 * approving it starts the follow-up holding the grant, denying it starts
 * nothing, and a reply instead closes it `unanswered`.
 */
import { describe, expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { UserAuthorizationService } from "@/access/authorization/application/user-authorization-service";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { conversations, taskGrantRequests, tasks } from "@/lib/db/schema";
import {
  actOnTaskAndAdvance,
  pipelineTerminalTaskRunHandlers,
} from "@/pipeline-executions/pipeline-run/application/task-and-advance";
import { ProjectMembership } from "@/projects/project/domain/project-membership";
import { claimTaskRuns } from "@/tasks/task-run/application/claim-task-runs";
import { decideGrantRequest } from "@/tasks/task/application/decide-grant-request";
import { REPO_WRITE_GRANT } from "@/tasks/task/domain/grants";
import { type Grant } from "@/tasks/task/contracts/grants";
import { serialTest, unwrapAsync } from "tests/utils";
import { createRepoConversationHarness } from "./repo-conversation-test-support";

const ASK_LINE = "You can't push. If the change needs pushing, ask for access.";

describe("repo conversations: asking for the repo grant", () => {
  const { h, created, claim, latestOf, runsOf, reply, statusOf } =
    createRepoConversationHarness();

  /**
   * A project member holding `executions:write` but not `code:write`. No
   * built-in role is like that, so the grant is faked: a `read` membership
   * returned for any permission.
   */
  const withoutCodeWrite = (): UserAuthorizationService => {
    const { projectId, ownerId } = h.requireSetup();
    const grant = {
      orgId: projectId,
      membership: ProjectMembership.create({
        projectId,
        userId: ownerId,
        role: "read",
      }),
      isPublicNonMemberGrant: false,
    };
    return {
      actorId: ownerId,
      hasProjectPermission: () => Promise.resolve(false),
      requireProjectPermission: () => Promise.resolve(grant),
      requirePermissionOnProject: () => grant,
      requireProjectMember: () => Promise.resolve(grant.membership),
    };
  };

  const ownerAuthz = () =>
    h.appContext.createUserAuthorizationService(h.requireSetup().ownerId);

  /** Answers the chat's run asking for `grants`; the raw yield response. */
  const ask = async (taskRunId: string, grants: Grant[]) => {
    const claimToken = await claim(taskRunId);
    await h.workerContext(taskRunId, claimToken);
    return await h.apiClient.api["task-runs"]({ taskRunId }).yields.post(
      {
        claimToken,
        message: "I made the fix; it needs pushing.",
        grantRequest: { reason: "To push the fix", grants },
      },
      { headers: h.requireSetup().headers },
    );
  };

  const requestsOf = async (taskId: string) =>
    await getDb()
      .select()
      .from(taskGrantRequests)
      .where(eq(taskGrantRequests.taskId, taskId));

  const tasksOf = async (conversationId: string) =>
    await getDb()
      .select()
      .from(tasks)
      .where(eq(tasks.conversationId, conversationId));

  const conversationStatus = async (conversationId: string) =>
    (
      await getDb()
        .select({ status: conversations.status })
        .from(conversations)
        .where(eq(conversations.id, conversationId))
    )[0]?.status;

  /** A chat whose first turn ended asking for the repo grant. */
  const requested = async () => {
    const chat = await created("Fix the checkout bug");
    await unwrapAsync(ask(chat.taskRunId, [REPO_WRITE_GRANT]));
    const [request] = await requestsOf(chat.taskId);
    if (!request) {
      throw new Error("Expected the chat's grant request");
    }
    return { ...chat, requestId: parseUuidV7(request.id) };
  };

  const decide = (grantRequestId: UuidV7, approved: Grant[]) =>
    h.apiClient.api["task-grant-requests"]({ grantRequestId }).decision.post(
      { approved },
      { headers: h.requireSetup().headers },
    );

  const claimedTaskIds = async (
    userAuthz: UserAuthorizationService,
    workerId: string,
  ) =>
    (
      await claimTaskRuns(
        { projectId: h.requireSetup().projectId, workerId, batchSize: 50 },
        {
          userAuthz,
          taskRunRepo: h.appContext.taskRunRepo,
          taskRepo: h.appContext.taskRepo,
          timeProvider: h.appContext.timeProvider,
          terminalTaskHandlers: pipelineTerminalTaskRunHandlers(h.appContext),
          logFeedConnection: null,
        },
      )
    ).map((claimed) => claimed.task.taskId);

  serialTest(
    "the request ends the turn: the Task succeeds and the request stays pending, linked from the closing message",
    async () => {
      const chat = await requested();

      const [task] = await tasksOf(chat.conversationId);
      expect(task?.status).toBe("succeeded");
      const [request] = await requestsOf(chat.taskId);
      expect(request).toMatchObject({
        status: "pending",
        taskRunId: chat.taskRunId,
        requestedJson: [REPO_WRITE_GRANT],
      });
      const detail = await h
        .conversationRoutes(parseUuidV7(chat.conversationId))
        .get({ headers: h.requireSetup().headers });
      expect(detail.data?.status).toBe("idle");
      const messages = await h.messagesOf(parseUuidV7(chat.conversationId));
      expect(messages.at(-1)).toMatchObject({
        authorKind: "agent",
        grantRequestId: chat.requestId,
      });
    },
  );

  serialTest("a chat asking for a work item grant is refused", async () => {
    const chat = await created();

    const response = await ask(chat.taskRunId, [
      {
        resource: "workItem",
        action: "create",
        scope: "project",
        labels: ["intake"],
      },
    ]);

    expect(response.error?.status).toBe(422);
    expect(JSON.stringify(response.error?.value)).toContain(
      "A chat may only ask for write on repo",
    );
    expect(await requestsOf(chat.taskId)).toEqual([]);
  });

  serialTest(
    "a member without code:write can't approve the repo grant",
    async () => {
      const chat = await requested();

      const refused = actOnTaskAndAdvance(
        decideGrantRequest,
        { grantRequestId: chat.requestId, approved: [REPO_WRITE_GRANT] },
        { ...h.appContext, userAuthz: withoutCodeWrite() },
      );

      expect(await statusOf(refused)).toEqual({
        status: 403,
        code: "CODE_WRITE_REQUIRED",
      });
      const [request] = await requestsOf(chat.taskId);
      expect(request?.status).toBe("pending");
      expect(await tasksOf(chat.conversationId)).toHaveLength(1);
    },
  );

  serialTest(
    "approving starts a follow-up holding the grant, claimable only by a code:write worker",
    async () => {
      const chat = await requested();

      const conversation = await unwrapAsync(
        decide(chat.requestId, [REPO_WRITE_GRANT]),
      );

      expect(conversation.id).toBe(chat.conversationId);
      const [request] = await requestsOf(chat.taskId);
      expect(request).toMatchObject({
        status: "decided",
        approvedJson: [REPO_WRITE_GRANT],
      });
      const followUp = await latestOf(chat.conversationId);
      expect(followUp.taskId).not.toBe(chat.taskId);
      expect(followUp.task.grants).toContainEqual(REPO_WRITE_GRANT);
      expect(followUp.run.status).toBe("queued");
      expect(await conversationStatus(chat.conversationId)).toBe("queued");
      const last = (await h.messagesOf(parseUuidV7(chat.conversationId))).at(
        -1,
      );
      expect(last).toMatchObject({
        authorKind: "system",
        grantRequestId: chat.requestId,
      });
      expect(last?.body).toEndWith("approved the requested grant");

      expect(await claimedTaskIds(withoutCodeWrite(), "worker-read")).toEqual(
        [],
      );
      expect(await claimedTaskIds(ownerAuthz(), "worker-owner")).toEqual([
        parseUuidV7(followUp.taskId),
      ]);
    },
  );

  serialTest(
    "the follow-up's context holds repo.write and drops the ask-for-access line",
    async () => {
      const chat = await requested();
      await unwrapAsync(decide(chat.requestId, [REPO_WRITE_GRANT]));
      const followUp = await latestOf(chat.conversationId);

      const context = await h.workerContext(
        followUp.taskRunId,
        await claim(followUp.taskRunId),
      );

      expect(context.repo).toEqual({ write: true, appCovered: false });
      expect(context.agentPrompt.promptText).not.toContain(ASK_LINE);
      expect(context.agentPrompt.promptText).toContain("commit and push it");
    },
  );

  serialTest(
    "the follow-up of a gitCredentials none chat gets git credentials once the grant is approved",
    async () => {
      const chat = await requested();
      await unwrapAsync(decide(chat.requestId, [REPO_WRITE_GRANT]));
      const followUp = await latestOf(chat.conversationId);

      const context = await h.workerContext(
        followUp.taskRunId,
        await claim(followUp.taskRunId),
      );

      expect(context.runtime.repo).toMatchObject({
        mode: "readOnly",
        gitCredentials: "auto",
      });
    },
  );

  serialTest("denying posts the decision and starts nothing", async () => {
    const chat = await requested();

    await unwrapAsync(decide(chat.requestId, []));

    const [request] = await requestsOf(chat.taskId);
    expect(request).toMatchObject({ status: "decided", approvedJson: [] });
    expect(await tasksOf(chat.conversationId)).toHaveLength(1);
    expect(await runsOf(chat.taskId)).toHaveLength(1);
    expect(await conversationStatus(chat.conversationId)).toBe("idle");
    const last = (await h.messagesOf(parseUuidV7(chat.conversationId))).at(-1);
    expect(last).toMatchObject({
      authorKind: "system",
      grantRequestId: chat.requestId,
    });
    expect(last?.body).toEndWith("denied the request");
  });

  serialTest(
    "a reply instead of a decision closes the request unanswered and starts a follow-up without the grant",
    async () => {
      const chat = await requested();

      expect(
        await reply(parseUuidV7(chat.conversationId), "Just give me a patch."),
      ).toMatchObject({ status: 200 });

      const [request] = await requestsOf(chat.taskId);
      expect(request?.status).toBe("unanswered");
      const followUp = await latestOf(chat.conversationId);
      expect(followUp.taskId).not.toBe(chat.taskId);
      expect(followUp.task.grants).not.toContainEqual(REPO_WRITE_GRANT);
      expect(followUp.task.grantRequests).toBe(true);
      expect(
        (await decide(chat.requestId, [REPO_WRITE_GRANT])).error?.status,
      ).toBe(409);
    },
  );
});
