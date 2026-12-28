import { unwrapAsync } from "tests/utils";
import { environmentContent } from "tests/pipeline-definitions/environment/integration/environment-test-support";
import type { SlackHarness, SlackTestUser } from "./slack-install-test-support";

/**
 * A harness with an owner and a project with Slack installed, and helpers
 * for the integration routes.
 */
export const createInstalledSlackProject = async (h: SlackHarness) => {
  const owner = await h.user("owner");
  const projectId = await h.project(owner);
  await h.install(owner, projectId);
  const integrationId = await h.slackIntegrationId(owner, projectId);

  const item = () =>
    h.apiClient.api.projects({ projectId }).integrations({ integrationId })
      .slack;

  const detail = async (actor: SlackTestUser = owner) =>
    h.record(await unwrapAsync(item().get({ headers: actor.authHeaders })));

  const publishEnvironment = async (name: string) => {
    await unwrapAsync(
      h.apiClient.api
        .projects({ projectId })
        .environments({ name })
        .put({ content: environmentContent() }, { headers: owner.authHeaders }),
    );
  };

  const putGroup = async (key: string, per: "workItem" | "project") => {
    await unwrapAsync(
      h.apiClient.api
        .projects({ projectId })
        ["concurrency-groups"]({ key })
        .put({ per, max: 1, waiting: 0 }, { headers: owner.authHeaders }),
    );
  };

  return {
    h,
    owner,
    projectId,
    integrationId,
    detail,
    publishEnvironment,
    putGroup,
  };
};
