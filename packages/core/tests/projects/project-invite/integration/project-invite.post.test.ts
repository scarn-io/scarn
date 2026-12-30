import { beforeAll, describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import { createAppContext } from "@/lib/di";
import {
  PROJECT_ROLE_NAMES,
  permissionsForRole,
} from "@/projects/project/contracts/project-role";
import { createScarnTreaty } from "tests/treaty";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import {
  createTestUserAndSession,
  type TestUserAndSession,
} from "../../project/integration/auth-test-utils";

describe("project invite create endpoint", () => {
  const app = createApp(
    createAppContext({
      timeProvider: fixedTimeProvider(new Date("2026-04-24T12:00:00.000Z")),
    }),
  );
  const apiClient = createScarnTreaty(app);

  const ownerEmail = `invite-post-owner-${crypto.randomUUID()}@example.com`;
  let owner: TestUserAndSession;
  let projectId: string;

  const invites = () => apiClient.api.projects({ projectId }).invites;
  const uniqueEmail = (label: string) =>
    `invite-post-${label}-${crypto.randomUUID()}@example.com`;

  beforeAll(async () => {
    owner = await createTestUserAndSession({ email: ownerEmail });
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Invite Post Project",
          description: null,
          gitUrl: "https://github.com/example/invite-post.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    projectId = project.id;
  });

  concurrentTest.each(PROJECT_ROLE_NAMES)(
    "%s role resolves its permissions",
    async (role) => {
      const { data, error } = await invites().post(
        { email: uniqueEmail(role), role, restriction: "specific_email" },
        { headers: { ...owner.authHeaders } },
      );

      expect(error).toBeNull();
      expect(data?.invite.role).toBe(role);
      expect(data?.invite.permissions).toEqual([...permissionsForRole(role)]);
    },
  );

  concurrentTest(
    "supersedes an existing pending invite for the same email",
    async () => {
      const targetEmail = uniqueEmail("supersede");
      await unwrapAsync(
        invites().post(
          { email: targetEmail, role: "read", restriction: "specific_email" },
          { headers: { ...owner.authHeaders } },
        ),
      );

      const second = await unwrapAsync(
        invites().post(
          { email: targetEmail, role: "write", restriction: "specific_email" },
          { headers: { ...owner.authHeaders } },
        ),
      );

      expect(second.invite).toMatchObject({ status: "pending", role: "write" });
      const inviteList = await unwrapAsync(
        invites().get({ headers: { ...owner.authHeaders } }),
      );
      const pendingForEmail = inviteList.filter((i) => i.email === targetEmail);
      expect(pendingForEmail.map((i) => i.id)).toEqual([second.invite.id]);
    },
  );

  concurrentTest(
    "rejects role 'owner' at schema validation (422)",
    async () => {
      const { data, error } = await invites().post(
        {
          email: uniqueEmail("owner-role"),
          role: "owner" as never,
          restriction: "specific_email",
        },
        { headers: { ...owner.authHeaders } },
      );

      expect(data).toBeNull();
      expect(error?.status).toBe(422);
    },
  );

  concurrentTest("rejects inviting an existing member with 409", async () => {
    const { data, error } = await invites().post(
      { email: ownerEmail, role: "write", restriction: "specific_email" },
      { headers: { ...owner.authHeaders } },
    );

    expect(data).toBeNull();
    expect(error?.status).toBe(409);
    expect(error?.value).toMatchObject({ code: "INVITE_ALREADY_MEMBER" });
  });

  concurrentTest(
    "returns 403 when a write member tries to create, list or revoke invites",
    async () => {
      const writerEmail = uniqueEmail("writer");
      const writer = await createTestUserAndSession({ email: writerEmail });
      const { inviteUrl } = await unwrapAsync(
        invites().post(
          { email: writerEmail, role: "write", restriction: "specific_email" },
          { headers: { ...owner.authHeaders } },
        ),
      );
      await unwrapAsync(
        apiClient.api["project-invites"]({
          token: inviteUrl.split("/invite/")[1] ?? "",
        }).accept.post(undefined, { headers: { ...writer.authHeaders } }),
      );
      const pending = await unwrapAsync(
        invites().post(
          {
            email: uniqueEmail("target"),
            role: "read",
            restriction: "specific_email",
          },
          { headers: { ...owner.authHeaders } },
        ),
      );

      const create = await invites().post(
        {
          email: uniqueEmail("target"),
          role: "read",
          restriction: "specific_email",
        },
        { headers: { ...writer.authHeaders } },
      );
      const list = await invites().get({ headers: { ...writer.authHeaders } });
      const revoke = await invites()({
        inviteId: pending.invite.id,
      }).revoke.post(undefined, { headers: { ...writer.authHeaders } });

      expect(create.error?.status).toBe(403);
      expect(create.error?.value).toMatchObject({ code: "UNAUTHORIZED" });
      expect(list.error?.status).toBe(403);
      expect(revoke.error?.status).toBe(403);
    },
  );
});
