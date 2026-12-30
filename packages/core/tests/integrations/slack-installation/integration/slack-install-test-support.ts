import { createApp } from "@scarn/api/app";
import { parseUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { createAppContext } from "@/lib/di";
import { RecordingAnalytics } from "@/lib/analytics/recording-analytics";
import { FetchSlackWebApi } from "@/integrations/slack-api/infra/slack-web-api";
import type { ProjectRole } from "@/projects/project/contracts/project-role";
import { createScarnTreaty } from "tests/treaty";
import { unwrapAsync } from "tests/utils";
import {
  createTestUserAndSession,
  type TestUserAndSession,
} from "tests/projects/project/integration/auth-test-utils";
import { addProjectMember } from "tests/pipeline-definitions/environment/integration/environment-test-support";
import {
  FAKE_SLACK_CLIENT_ID,
  FAKE_SLACK_CLIENT_SECRET,
  FAKE_SLACK_SIGNING_SECRET,
  FakeSlack,
} from "tests/integrations/support/fake-slack";

export type SlackTestUser = TestUserAndSession & { email: string };

/**
 * An API app wired to its own `FakeSlack` (a workspace with a unique team
 * id), plus helpers to drive the install round trip through `app.handle`
 * (the install and callback are browser redirects) and the JSON routes
 * through the API client. Every response body read through `read` is kept
 * so a test can check none carries a bot token.
 */
export const createSlackHarness = (options: { configured?: boolean } = {}) => {
  const slack = new FakeSlack().start();
  slack.teamId = `T${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  slack.botToken = `xoxb-${crypto.randomUUID()}`;
  const clock = { offsetMs: 0 };
  const analytics = new RecordingAnalytics();
  const appContext = createAppContext({
    analytics,
    timeProvider: {
      now: () => new Date(Date.now() + clock.offsetMs),
      nowIso: () => new Date(Date.now() + clock.offsetMs).toISOString(),
    },
    slackWebApi: new FetchSlackWebApi({ baseUrl: slack.baseUrl }),
    slackAppConfig: () =>
      options.configured === false
        ? null
        : {
            clientId: FAKE_SLACK_CLIENT_ID,
            clientSecret: FAKE_SLACK_CLIENT_SECRET,
            signingSecret: FAKE_SLACK_SIGNING_SECRET,
          },
  });
  const app = createApp(appContext);
  const apiClient = createScarnTreaty(app);
  const bodies: string[] = [];

  const record = <T>(value: T): T => {
    bodies.push(JSON.stringify(value));
    return value;
  };

  const user = async (label: string): Promise<SlackTestUser> => {
    const email = `slack-${label}-${crypto.randomUUID()}@example.com`;
    return { ...(await createTestUserAndSession({ email })), email };
  };

  const project = async (owner: SlackTestUser, name = "Slack project") => {
    const created = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: `${name} ${crypto.randomUUID().slice(0, 8)}`,
          description: null,
          gitUrl: "https://github.com/example/slack.git",
        },
        { headers: owner.authHeaders },
      ),
    );
    return parseUuidV7(created.id);
  };

  const addMember = async (
    projectId: UuidV7,
    owner: SlackTestUser,
    member: SlackTestUser,
    role: ProjectRole,
  ) => {
    await addProjectMember(apiClient, projectId, owner, member, role);
  };

  const get = async (
    path: string,
    actor: TestUserAndSession | null,
  ): Promise<Response> => {
    const response = await app.handle(
      new Request(`http://localhost/api${path}`, {
        headers: actor ? actor.authHeaders : {},
      }),
    );
    bodies.push(
      `${response.headers.get("location") ?? ""} ${await response.clone().text()}`,
    );
    return response;
  };

  /** Starts the install and returns the signed `state` from Slack's authorize URL. */
  const startInstall = async (
    actor: TestUserAndSession,
    projectId: UuidV7,
    returnTo = "/settings/integrations",
  ): Promise<{ response: Response; state: string | null }> => {
    const response = await get(
      `/integrations/slack/install?projectId=${projectId}&returnTo=${encodeURIComponent(returnTo)}`,
      actor,
    );
    const location = response.headers.get("location");
    return {
      response,
      state: location ? new URL(location).searchParams.get("state") : null,
    };
  };

  const callback = async (
    actor: TestUserAndSession,
    params: Record<string, string>,
  ): Promise<URL> => {
    const response = await get(
      `/integrations/slack/callback?${new URLSearchParams(params).toString()}`,
      actor,
    );
    const location = response.headers.get("location");
    if (response.status !== 302 || !location) {
      throw new Error(`callback answered ${String(response.status)}`);
    }
    return new URL(location);
  };

  /** The full round trip with a fresh code; returns the callback's redirect. */
  const install = async (actor: TestUserAndSession, projectId: UuidV7) => {
    const code = `code-${crypto.randomUUID()}`;
    slack.oauthCodes.add(code);
    const { state } = await startInstall(actor, projectId);
    return await callback(actor, { code, state: state ?? "" });
  };

  const integrations = (projectId: UuidV7) =>
    apiClient.api.projects({ projectId }).integrations;

  const listIntegrations = async (
    actor: TestUserAndSession,
    projectId: UuidV7,
  ) =>
    record(
      await unwrapAsync(
        integrations(projectId).get({ headers: actor.authHeaders }),
      ),
    );

  const slackIntegrationId = async (
    actor: TestUserAndSession,
    projectId: UuidV7,
  ): Promise<string> => {
    const found = (await listIntegrations(actor, projectId)).find(
      (integration) => integration.kind === "slack",
    );
    if (!found) throw new Error("no Slack integration");
    return found.id;
  };

  return {
    slack,
    /** Move this app's clock forward, e.g. past a state's expiry. */
    clock,
    analytics,
    appContext,
    app,
    apiClient,
    bodies,
    record,
    user,
    project,
    addMember,
    get,
    startInstall,
    callback,
    install,
    integrations,
    listIntegrations,
    slackIntegrationId,
    stop: () => slack.stop(),
  };
};

export type SlackHarness = ReturnType<typeof createSlackHarness>;
