import { afterEach, describe, expect, mock, test } from "bun:test";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { projectMemberships, secrets } from "@/lib/db/schema";
import { createUuidV7, parseUuidV7 } from "@/common/contracts/uuid-v7";
import { unwrapAsync } from "tests/utils";
import {
  createSecretsTestUser,
  daysFromNow,
  SECRETS_TEST_NOW,
} from "tests/secrets/secret/integration/secret-test-support";
import {
  installJiraCommentClientMock,
  MOCKED_JIRA_COMMENT_ID,
  uninstallJiraCommentClientMock,
} from "./comment-draft-jira-fetch-support";
import {
  approve,
  createProject,
  createWorkItem,
  JIRA_BASE_URL,
  jira,
  loadDeliveries,
  loadSecretRow,
  saveJiraSecret,
  seedDraft,
  seedProviderDraft,
} from "./comment-draft-approve-support";

/**
 * Jira-only approve behaviour: credentials from a saved `jira_api_key`
 * secret, and resolving which of several Jira integrations a draft posts
 * to. The shared Jira happy path, missing-credential and failure cases live
 * in `work-item-comment-draft.approve.test.ts`.
 *
 * `postJiraIssueComment` is replaced via `mock.module`, so tests run
 * serially.
 */
describe("approve comment draft — Jira", () => {
  afterEach(async () => {
    await uninstallJiraCommentClientMock();
    mock.restore();
  });

  describe("Jira saved-secret credentials", () => {
    const seedJiraDraft = async () => {
      const { calls } = await installJiraCommentClientMock();
      const seeded = await seedProviderDraft(jira);
      return { calls, ...seeded };
    };

    test("a saved secret posts with its own email and token, and marks it used", async () => {
      const { calls, owner, notificationId } = await seedJiraDraft();
      const token = `saved-token-${crypto.randomUUID()}`;
      const secret = await saveJiraSecret(owner, {
        email: "saved@acme.test",
        value: token,
      });

      await unwrapAsync(
        approve(
          notificationId,
          { body: "Saved key comment", credential: { secretId: secret.id } },
          owner.authHeaders,
        ),
      );

      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        baseUrl: JIRA_BASE_URL,
        email: "saved@acme.test",
        apiToken: token,
        issueKey: "PROJ-123",
      });
      expect((await loadSecretRow(secret.id))?.lastUsedAt?.toISOString()).toBe(
        SECRETS_TEST_NOW.toISOString(),
      );
    });

    test("two users approving in the same project each post with their own email", async () => {
      const { calls, owner, projectId, workItemId } = await seedJiraDraft();
      const teammate = await createSecretsTestUser();
      await getDb().insert(projectMemberships).values({
        projectId,
        userId: teammate.userId,
        role: "admin",
      });
      const ownerSecret = await saveJiraSecret(owner, {
        email: "owner@acme.test",
        value: "owner-token",
      });
      const teammateSecret = await saveJiraSecret(teammate, {
        email: "teammate@acme.test",
        value: "teammate-token",
      });
      const ownerDraft = await seedDraft(owner, projectId, workItemId);
      const teammateDraft = await seedDraft(owner, projectId, workItemId);

      await unwrapAsync(
        approve(
          ownerDraft,
          { body: "Owner comment", credential: { secretId: ownerSecret.id } },
          owner.authHeaders,
        ),
      );
      await unwrapAsync(
        approve(
          teammateDraft,
          {
            body: "Teammate comment",
            credential: { secretId: teammateSecret.id },
          },
          teammate.authHeaders,
        ),
      );

      expect(calls.map((call) => [call.email, call.apiToken])).toEqual([
        ["owner@acme.test", "owner-token"],
        ["teammate@acme.test", "teammate-token"],
      ]);
    });

    test("422s for both secretId and apiKey, or an apiKey without an email", async () => {
      const { calls, owner, notificationId } = await seedJiraDraft();

      const both = await approve(
        notificationId,
        {
          body: "Comment",
          credential: {
            secretId: createUuidV7(),
            email: "x@acme.test",
            apiKey: "token",
          },
        },
        owner.authHeaders,
      );
      const noEmail = await approve(
        notificationId,
        { body: "Comment", credential: { apiKey: "token" } },
        owner.authHeaders,
      );

      expect(both.error?.status).toBe(422);
      expect(noEmail.error?.status).toBe(422);
      expect(calls).toHaveLength(0);
    });

    test("another user's secretId 404s without calling Jira", async () => {
      const { calls, owner, notificationId } = await seedJiraDraft();
      const stranger = await createSecretsTestUser();
      const strangerSecret = await saveJiraSecret(stranger);

      const { error } = await approve(
        notificationId,
        { body: "Comment", credential: { secretId: strangerSecret.id } },
        owner.authHeaders,
      );

      expect(error?.status).toBe(404);
      expect(error?.value).toMatchObject({ code: "SECRET_NOT_FOUND" });
      expect(calls).toHaveLength(0);
    });

    test("an expired secret fails with SECRET_EXPIRED without calling Jira", async () => {
      const { calls, owner, notificationId } = await seedJiraDraft();
      const secret = await saveJiraSecret(owner, {
        expiresAt: daysFromNow(1),
      });
      await getDb()
        .update(secrets)
        .set({ expiresAt: new Date(daysFromNow(-1)) })
        .where(eq(secrets.id, parseUuidV7(secret.id)));

      const { error } = await approve(
        notificationId,
        { body: "Comment", credential: { secretId: secret.id } },
        owner.authHeaders,
      );

      expect(error?.status).toBe(400);
      expect(error?.value).toMatchObject({ code: "SECRET_EXPIRED" });
      expect(calls).toHaveLength(0);
      expect((await loadSecretRow(secret.id))?.lastUsedAt).toBeNull();
    });

    test("a Jira 401 with a saved secret names the key, leaks no token, and leaves lastUsedAt unset", async () => {
      const { owner, notificationId } = await seedProviderDraft(jira);
      await installJiraCommentClientMock({ shouldFail: true });
      const token = `rejected-token-${crypto.randomUUID()}`;
      const secret = await saveJiraSecret(owner, {
        name: "Work Jira",
        email: "rejected@acme.test",
        value: token,
      });
      const expectedMessage =
        'Jira rejected the saved key "Work Jira". Check its email and token, or replace it.';

      const { error } = await approve(
        notificationId,
        { body: "Saved key attempt", credential: { secretId: secret.id } },
        owner.authHeaders,
      );

      expect(error?.status).toBe(400);
      expect(error?.value).toMatchObject({
        code: "JIRA_API_KEY_REJECTED",
        detail: expectedMessage,
      });
      const errorJson = JSON.stringify(error?.value);
      expect(errorJson).not.toContain(token);
      expect(errorJson).not.toContain("rejected@acme.test");
      const { commentDelivery } = await loadDeliveries(notificationId);
      expect(commentDelivery?.status).toBe("failed");
      expect(commentDelivery?.suppressionReason).toBe(expectedMessage);
      expect((await loadSecretRow(secret.id))?.lastUsedAt).toBeNull();
    });
  });

  /**
   * A project may have several active Jira integrations (different sites).
   * The one for a draft is the integration whose `projectKeys` contain the
   * key derived from the work item's `platformKey` — never simply the first.
   */
  describe("Jira integration resolution", () => {
    const ALPHA_BASE_URL = "https://alpha.atlassian.net";
    const jiraIntegration = (baseUrl: string, projectKey: string) => ({
      kind: "jira",
      externalScope: { baseUrl, projectKeys: [projectKey] },
    });
    const pastedCredential = {
      email: "approver@acme.com",
      apiKey: "test-api-key",
    };

    const seedResolutionDraft = async (
      platformKey: string,
      extraIntegrations: Array<Record<string, unknown>> = [],
    ) => {
      const { calls } = await installJiraCommentClientMock();
      const owner = await createSecretsTestUser();
      const projectId = await createProject(owner, jira.gitUrl, [
        jiraIntegration(ALPHA_BASE_URL, "ALPHA"),
        jiraIntegration("https://beta.atlassian.net", "BETA"),
        ...extraIntegrations,
      ]);
      const workItemId = await createWorkItem(owner, projectId, {
        platform: "jira",
        platformId: null,
        platformKey,
        fields: null,
      });
      const notificationId = await seedDraft(owner, projectId, workItemId);
      return { calls, owner, notificationId };
    };

    test("resolves the integration whose projectKeys include the derived key, and posts using that integration's baseUrl", async () => {
      const { calls, owner, notificationId } =
        await seedResolutionDraft("ALPHA-123");

      const comment = await unwrapAsync(
        approve(
          notificationId,
          {
            body: "Resolved against the alpha site",
            credential: pastedCredential,
          },
          owner.authHeaders,
        ),
      );

      expect(comment.externalCommentId).toBe(MOCKED_JIRA_COMMENT_ID);
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        baseUrl: ALPHA_BASE_URL,
        email: "approver@acme.com",
        apiToken: "test-api-key",
        issueKey: "ALPHA-123",
      });
    });

    test("404s when the derived project key matches no active Jira integration", async () => {
      const { calls, owner, notificationId } =
        await seedResolutionDraft("GAMMA-1");

      const { data, error } = await approve(
        notificationId,
        {
          body: "No integration should match this",
          credential: pastedCredential,
        },
        owner.authHeaders,
      );

      expect(data).toBeNull();
      expect(error?.status).toBe(404);
      expect(error?.value).toMatchObject({
        code: "JIRA_PROJECT_INTEGRATION_NOT_FOUND",
      });
      expect(calls).toHaveLength(0);
    });

    test("422s when the derived project key matches more than one active Jira integration", async () => {
      // A third site that also claims the "ALPHA" project key.
      const { calls, owner, notificationId } = await seedResolutionDraft(
        "ALPHA-999",
        [jiraIntegration("https://alpha-2.atlassian.net", "ALPHA")],
      );

      const { data, error } = await approve(
        notificationId,
        {
          body: "Two integrations should match this",
          credential: pastedCredential,
        },
        owner.authHeaders,
      );

      expect(data).toBeNull();
      expect(error?.status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "WORK_ITEM_JIRA_INTEGRATION_AMBIGUOUS",
      });
      expect(calls).toHaveLength(0);
    });
  });
});
