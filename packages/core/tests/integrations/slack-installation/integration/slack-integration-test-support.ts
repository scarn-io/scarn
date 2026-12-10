import type { UuidV7 } from "@/common/contracts/uuid-v7";
import type { UpdateSlackIntegrationBody } from "@/integrations/project-integration/contracts/slack-integration-contracts";
import { unwrapAsync } from "tests/utils";
import { environmentContent } from "tests/pipeline-definitions/environment/integration/environment-test-support";
import { FAKE_SLACK_BOT_USER_ID } from "tests/integrations/support/fake-slack";
import type { SlackHarness, SlackTestUser } from "./slack-install-test-support";

/**
 * A harness with five channels in the workspace (public, public with the
 * bot, private with the bot, private without, archived), an owner and a
 * project with Slack installed, and helpers for the integration routes.
 */
export const createInstalledSlackProject = async (h: SlackHarness) => {
  h.slack.addChannel({ id: "C0GENERAL", name: "general" });
  h.slack.addChannel({
    id: "C0HELP",
    name: "eng-help",
    members: [FAKE_SLACK_BOT_USER_ID],
  });
  h.slack.addChannel({
    id: "C0SECRET",
    name: "secret",
    isPrivate: true,
    members: [FAKE_SLACK_BOT_USER_ID],
  });
  h.slack.addChannel({ id: "C0HIDDEN", name: "hidden", isPrivate: true });
  h.slack.addChannel({ id: "C0OLD", name: "old", isArchived: true });
  const owner = await h.user("owner");
  const projectId = await h.project(owner);
  await h.install(owner, projectId);
  const integrationId = await h.slackIntegrationId(owner, projectId);

  const item = (pid: UuidV7 = projectId, iid: string = integrationId) =>
    h.apiClient.api
      .projects({ projectId: pid })
      .integrations({ integrationId: iid }).slack;

  const patchAs = async (
    actor: SlackTestUser,
    body: UpdateSlackIntegrationBody,
    pid: UuidV7 = projectId,
    iid: string = integrationId,
  ) => {
    const result = await item(pid, iid).patch(body, {
      headers: actor.authHeaders,
    });
    h.record([result.data, result.error]);
    return result;
  };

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
    patchAs,
    detail,
    publishEnvironment,
    putGroup,
  };
};
