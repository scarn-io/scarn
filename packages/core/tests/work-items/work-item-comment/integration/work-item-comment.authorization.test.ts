import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import { createAppContext } from "@/lib/di";
import {
  parseWorkItemId,
  type WorkItemId,
} from "@/work-items/work-item/contracts/work-item-id";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createScarnTreaty } from "tests/treaty";
import {
  createTestUserAndSession,
  type TestUserAndSession,
} from "tests/projects/project/integration/auth-test-utils";

describe("work item comment authorization", () => {
  const app = createApp(
    createAppContext({
      timeProvider: fixedTimeProvider(new Date("2026-04-22T12:00:00.000Z")),
    }),
  );
  const apiClient = createScarnTreaty(app);
  let owner: TestUserAndSession;
  let outsider: TestUserAndSession;
  let workItemId: WorkItemId;

  const createOwnerComment = async (body: string) =>
    await unwrapAsync(
      apiClient.api["work-item-comments"].post(
        { workItemId, body },
        { headers: { ...owner.authHeaders } },
      ),
    );

  const ownerCommentIds = async () =>
    (
      await unwrapAsync(
        apiClient.api["work-item-comments"].get({
          query: { workItemId },
          headers: { ...owner.authHeaders },
        }),
      )
    ).map((c) => c.id);

  beforeAll(async () => {
    [owner, outsider] = await Promise.all([
      createTestUserAndSession({
        email: `comment-auth-owner-${crypto.randomUUID()}@example.com`,
      }),
      createTestUserAndSession({
        email: `comment-auth-outsider-${crypto.randomUUID()}@example.com`,
      }),
    ]);
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Comment Authorization Project",
          description: null,
          gitUrl: "https://github.com/example/comment-auth.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    const workItem = await unwrapAsync(
      apiClient.api["work-items"].post(
        {
          projectId: project.id,
          platform: "github",
          platformId: `comment-auth-wi-${crypto.randomUUID()}`,
          platformKey: `#comment-auth-${crypto.randomUUID()}`,
          url: "https://github.com/example/repo/issues/1",
          title: "Commentable work item",
          description: "A work item to comment on",
          sourceCreatedAt: null,
          sourceUpdatedAt: null,
          fields: {},
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    workItemId = parseWorkItemId(workItem.id);
  });

  concurrentTest(
    "a non-author without comments:write cannot delete another user's comment",
    async () => {
      const ownerComment = await createOwnerComment("owner-only comment");

      const { error } = await apiClient.api["work-item-comments"]({
        commentId: ownerComment.id,
      }).delete(undefined, { headers: { ...outsider.authHeaders } });

      expect(error?.status).toBe(403);
      expect(await ownerCommentIds()).toContain(ownerComment.id);
    },
  );

  concurrentTest(
    "a non-author cannot edit another user's comment",
    async () => {
      const ownerComment = await createOwnerComment("owner comment to edit");

      const { error } = await apiClient.api["work-item-comments"]({
        commentId: ownerComment.id,
      }).patch({ body: "hijacked" }, { headers: { ...outsider.authHeaders } });

      expect(error?.status).toBe(403);
    },
  );
});
