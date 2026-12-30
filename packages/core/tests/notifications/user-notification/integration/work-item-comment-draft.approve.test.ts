import { afterEach, describe, expect, mock, test } from "bun:test";
import { parseWorkItemId } from "@/work-items/work-item/contracts/work-item-id";
import { unwrapAsync } from "tests/utils";
import { useGithubRelationshipsTestEnv } from "../../../integrations/github-ingest/integration/run-project-integration-sync-relationships-test-support";
import { COMMENT_POST_FAILURE_MESSAGE } from "./comment-draft-github-fetch-support";
import {
  JIRA_COMMENT_POST_FAILURE_MESSAGE,
  uninstallJiraCommentClientMock,
} from "./comment-draft-jira-fetch-support";
import {
  apiClient,
  approve,
  bitbucket,
  githubApp,
  githubToken,
  jira,
  loadDeliveries,
  manual,
  notificationStatus,
  seedProviderDraft,
} from "./comment-draft-approve-support";

/**
 * `approveCommentDraft` end to end, per work-item platform (GitHub App,
 * GitHub token, Bitbucket, Jira, and a Scarn item with no external thread):
 * the (possibly human-edited) draft body is posted to the platform, the
 * `work_item_platform_comment` delivery is recorded, and an agent-authored
 * `work_item_comments` row is promoted. Then the per-provider credential and
 * post-failure cases.
 *
 * Every notification also gets an `in_app` delivery that resolves to `sent`
 * immediately, so the overall status is `delivered` once the platform post
 * succeeds and `partially_delivered` when it fails. Fakes are process-global
 * (see `comment-draft-approve-support.ts`), so tests run serially.
 */
describe("approve comment draft", () => {
  useGithubRelationshipsTestEnv();

  afterEach(async () => {
    await uninstallJiraCommentClientMock();
    mock.restore();
  });

  describe.each([githubApp, githubToken, bitbucket, jira, manual])(
    "happy path — $name",
    (provider) => {
      test("posts the edited body, records a sent delivery, and promotes an agent-authored comment", async () => {
        const { owner, projectId, workItemId, notificationId } =
          await seedProviderDraft(provider);
        const posted = await provider.stubPost("ok");
        const editedBody =
          "Thanks for the detailed repro — we're investigating now.";

        const comment = await unwrapAsync(
          approve(
            notificationId,
            { body: editedBody, credential: provider.credential },
            owner.authHeaders,
          ),
        );

        expect(comment).toMatchObject({
          projectId,
          workItemId,
          authorUserId: null,
          authorKind: "agent",
          // The signal pipeline creates agent-sourced notifications with no
          // agent session threaded through.
          agentSessionId: null,
          sourceNotificationId: notificationId,
          body: editedBody,
          externalCommentId: provider.externalCommentId,
          externalCommentUrl: provider.externalCommentUrl,
          isPinned: false,
        });
        expect(posted()).toEqual(provider.expectedPosts);

        const { deliveries, commentDelivery, inAppDelivery } =
          await loadDeliveries(notificationId);
        expect(commentDelivery?.status).toBe("sent");
        expect(commentDelivery?.externalId).toBe(provider.externalCommentId);
        expect(commentDelivery?.externalUrl).toBe(provider.externalCommentUrl);
        expect(commentDelivery?.sentAt).not.toBeNull();
        expect(commentDelivery?.suppressionReason).toBeNull();
        expect(deliveries).toHaveLength(2);
        expect(inAppDelivery?.status).toBe("sent");
        expect(await notificationStatus(notificationId)).toBe("delivered");
      });
    },
  );

  test.each([
    { provider: githubToken, code: "GITHUB_TOKEN_REQUIRED" },
    { provider: bitbucket, code: "BITBUCKET_API_TOKEN_REQUIRED" },
    { provider: jira, code: "JIRA_API_KEY_REQUIRED" },
  ])(
    "$provider.name without a credential is $code and nothing is posted",
    async ({ provider, code }) => {
      const { owner, notificationId } = await seedProviderDraft(provider);
      const posted = await provider.stubPost("ok");

      const { data, error } = await approve(
        notificationId,
        { body: "No credential" },
        owner.authHeaders,
      );

      expect(data).toBeNull();
      expect(error?.status).toBe(400);
      expect(error?.value).toMatchObject({ code });
      expect(posted()).toHaveLength(0);
    },
  );

  test.each([
    {
      provider: githubToken,
      code: "GITHUB_TOKEN_REJECTED",
      credential: { token: "ghp_revoked_secret" },
      secret: "ghp_revoked_secret",
    },
    {
      provider: bitbucket,
      code: "BITBUCKET_API_TOKEN_REJECTED",
      credential: { email: "me@acme.test", apiToken: "bb-revoked-secret" },
      secret: "bb-revoked-secret",
    },
  ])(
    "$provider.name: a platform 401 is $code without the token",
    async ({ provider, code, credential, secret }) => {
      const { owner, notificationId } = await seedProviderDraft(provider);
      await provider.stubPost("rejected");

      const { error } = await approve(
        notificationId,
        { body: "Bad token", credential },
        owner.authHeaders,
      );

      expect(error?.status).toBe(400);
      expect(error?.value).toMatchObject({ code });
      expect(JSON.stringify(error?.value)).not.toContain(secret);
    },
  );

  describe("a failed post is recorded and can be retried", () => {
    const FAKE_JIRA_API_KEY = "atlassian-fake-api-key-do-not-leak-me";
    const PASTED_REJECTED_MESSAGE = "Jira rejected that email and API token.";

    test.each([
      {
        provider: githubApp,
        credential: undefined,
        expectFailure: (
          error: { status: number; value: unknown } | null,
          suppressionReason: string | null | undefined,
        ) => {
          expect(error?.status).toBe(502);
          expect(suppressionReason).toContain(COMMENT_POST_FAILURE_MESSAGE);
        },
      },
      {
        provider: jira,
        credential: { email: "approver@acme.com", apiKey: FAKE_JIRA_API_KEY },
        expectFailure: (
          error: { status: number; value: unknown } | null,
          suppressionReason: string | null | undefined,
        ) => {
          expect(error?.status).toBe(400);
          expect(error?.value).toMatchObject({
            code: "JIRA_API_KEY_REJECTED",
            detail: PASTED_REJECTED_MESSAGE,
          });
          const errorJson = JSON.stringify(error?.value);
          expect(errorJson).not.toContain(FAKE_JIRA_API_KEY);
          expect(errorJson).not.toContain(JIRA_COMMENT_POST_FAILURE_MESSAGE);
          expect(suppressionReason).toBe(PASTED_REJECTED_MESSAGE);
          expect(suppressionReason).not.toContain(FAKE_JIRA_API_KEY);
        },
      },
    ])(
      "$provider.name: records a failed delivery, creates no comment, then succeeds on retry without a second delivery row",
      async ({ provider, credential, expectFailure }) => {
        const { owner, workItemId, notificationId } =
          await seedProviderDraft(provider);
        await provider.stubPost("rejected");

        const failed = await approve(
          notificationId,
          { body: "First attempt", credential },
          owner.authHeaders,
        );

        expect(failed.data).toBeNull();
        const afterFailure = await loadDeliveries(notificationId);
        expectFailure(
          failed.error,
          afterFailure.commentDelivery?.suppressionReason,
        );
        expect(afterFailure.deliveries).toHaveLength(2);
        expect(afterFailure.commentDelivery?.status).toBe("failed");
        expect(afterFailure.commentDelivery?.externalId).toBeNull();
        expect(afterFailure.commentDelivery?.sentAt).toBeNull();
        expect(afterFailure.inAppDelivery?.status).toBe("sent");
        // The overall status is derived from every delivery: in_app sent +
        // platform comment failed.
        expect(await notificationStatus(notificationId)).toBe(
          "partially_delivered",
        );
        const commentsAfterFailure = await unwrapAsync(
          apiClient.api["work-item-comments"].get({
            query: { workItemId: parseWorkItemId(workItemId) },
            headers: owner.authHeaders,
          }),
        );
        expect(commentsAfterFailure).toHaveLength(0);

        await provider.stubPost("ok");
        const comment = await unwrapAsync(
          approve(
            notificationId,
            {
              body: "Retry attempt",
              credential: credential && {
                ...credential,
                apiKey: "corrected-jira-api-key",
              },
            },
            owner.authHeaders,
          ),
        );

        expect(comment).toMatchObject({
          authorKind: "agent",
          body: "Retry attempt",
          externalCommentId: provider.externalCommentId,
        });
        const afterRetry = await loadDeliveries(notificationId);
        expect(afterRetry.deliveries).toHaveLength(2);
        expect(afterRetry.commentDelivery?.status).toBe("sent");
        expect(afterRetry.commentDelivery?.externalId).toBe(
          provider.externalCommentId,
        );
        expect(await notificationStatus(notificationId)).toBe("delivered");
      },
    );
  });
});
