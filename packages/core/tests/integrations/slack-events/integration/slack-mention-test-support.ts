import { and, eq } from "drizzle-orm";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import type { ChatConfigLayer } from "@/conversations/chat-config/domain/chat-config";
import { SlackProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import { SLACK_MESSAGE_TOPIC } from "@/integrations/slack-events/contracts/slack-message-payload-stored";
import { getDb } from "@/lib/db";
import { outboxMessages, projects, tasks } from "@/lib/db/schema";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { environmentContent } from "tests/pipeline-definitions/environment/integration/environment-test-support";
import { createScarnTreaty } from "tests/treaty";
import { unwrapAsync } from "tests/utils";
import { FAKE_SLACK_BOT_USER_ID } from "tests/integrations/support/fake-slack";
import { createSlackEventsHarness } from "./slack-events-test-support";

export const CHANNEL = "C0GENERAL";
export const CHANNEL_NAME = "general";

/**
 * A project whose Slack integration listens in {@link CHANNEL}, with the
 * calls the mention tests make as its owner: the integration's settings, the
 * project's chat defaults and environments, and a worker's claim, context
 * and answer for a chat's run.
 */
export const setUpSlackMentionProject = async (
  options: Parameters<typeof createSlackEventsHarness>[0] = {},
) => {
  const h = createSlackEventsHarness(options);
  h.slack.addChannel({
    id: CHANNEL,
    name: CHANNEL_NAME,
    members: [FAKE_SLACK_BOT_USER_ID],
  });
  const apiClient = createScarnTreaty(h.app);
  const owner = await createTestUserAndSession({
    email: `slack-mention-${crypto.randomUUID()}@example.com`,
  });
  const headers = { ...owner.authHeaders };
  const project = await unwrapAsync(
    apiClient.api.projects.post(
      {
        name: "Slack Mention Project",
        description: "Project for Slack mention tests",
        gitUrl: "https://github.com/example/test-project.git",
      },
      { headers },
    ),
  );
  const projectId = parseUuidV7(project.id);
  const installationId = await h.install();
  const integration = await h.appContext.projectIntegrationRepo.create(
    SlackProjectIntegration.create({
      projectId,
      installationRef: installationId,
      scope: {
        teamId: h.slack.teamId,
        channels: [{ channelId: CHANNEL, name: CHANNEL_NAME }],
      },
    }),
  );
  const integrationId = parseUuidV7(integration.id);

  const setSettings = async (settings: ChatConfigLayer) =>
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .integrations({ integrationId })
        .slack.patch({ settings }, { headers }),
    );

  const setChatDefaults = async (chatDefaults: ChatConfigLayer | null) => {
    await getDb()
      .update(projects)
      .set({ chatDefaultsJson: chatDefaults })
      .where(eq(projects.id, projectId));
  };

  const publishEnvironment = async (name: string) =>
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .environments({ name })
        .put({ content: environmentContent() }, { headers }),
    );

  const listed = async () =>
    await unwrapAsync(
      apiClient.api.projects({ projectId }).integrations.get({ headers }),
    );

  /** The run ids a worker claims, filtered to `workItemId` when given. */
  const claims = async (filter: { workItemId?: UuidV7 } = {}) =>
    await unwrapAsync(
      apiClient.api["task-runs"].claims.post(
        {
          projectId,
          workerId: `slack-${crypto.randomUUID()}`,
          batchSize: 50,
          leaseDurationSeconds: 30,
          ...filter,
        },
        { headers },
      ),
    );

  const claim = async (taskRunId: string) => {
    const claimToken = (await claims()).find(
      (each) => each.task.id === taskRunId,
    )?.claimToken;
    if (!claimToken) {
      throw new Error("Expected to claim the chat's run");
    }
    return claimToken;
  };

  const workerContext = async (taskRunId: string, claimToken: string) =>
    await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId })["worker-context"].post(
        { claimToken },
        { headers },
      ),
    );

  /** Claims the run, fetches its context as a worker does, and answers. */
  const answer = async (taskRunId: string, message: string) => {
    const claimToken = await claim(taskRunId);
    await workerContext(taskRunId, claimToken);
    await unwrapAsync(
      apiClient.api["task-runs"]({ taskRunId }).yields.post(
        { claimToken, message },
        { headers },
      ),
    );
  };

  const taskView = async (taskId: string) =>
    await unwrapAsync(apiClient.api.tasks({ taskId }).get({ headers }));

  return {
    h,
    apiClient,
    headers,
    ownerId: parseUuidV7(owner.userId),
    projectId,
    installationId,
    integrationId,
    setSettings,
    setChatDefaults,
    publishEnvironment,
    listed,
    claims,
    claim,
    workerContext,
    answer,
    taskView,
  };
};

export type SlackMentionProject = Awaited<
  ReturnType<typeof setUpSlackMentionProject>
>;

export const tasksOf = (integrationId: UuidV7) =>
  getDb()
    .select()
    .from(tasks)
    .where(eq(tasks.startedByIntegrationId, integrationId));

export const slackMessagesIn = (orderingKey: string) =>
  getDb()
    .select()
    .from(outboxMessages)
    .where(
      and(
        eq(outboxMessages.topic, SLACK_MESSAGE_TOPIC),
        eq(outboxMessages.orderingKey, orderingKey),
      ),
    );

export const ephemeralsTo = async (teamId: string, threadTs: string) =>
  (await slackMessagesIn(`slack:${teamId}:${CHANNEL}:${threadTs}`)).filter(
    (row) => (row.payloadJson as { kind: string }).kind === "ephemeral",
  );
