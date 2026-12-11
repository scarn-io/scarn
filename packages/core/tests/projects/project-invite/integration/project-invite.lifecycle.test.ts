import { createAppContext } from "@/lib/di";
import { createApp } from "@scarn/api/app";
import { beforeAll, describe, expect, test } from "bun:test";
import { createScarnTreaty } from "tests/treaty";
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import {
  createTestUserAndSession,
  type TestUserAndSession,
} from "../../project/integration/auth-test-utils";

describe("project invite lifecycle", () => {
  const app = createApp(
    createAppContext({
      timeProvider: fixedTimeProvider(new Date("2026-04-24T12:00:00.000Z")),
    }),
  );
  const apiClient = createScarnTreaty(app);

  let owner: TestUserAndSession;
  let projectId: string;
  const inviteeEmail = `invitee-${crypto.randomUUID()}@example.com`;
  let inviteId: string;
  let rawToken: string;

  const invites = () => apiClient.api.projects({ projectId }).invites;

  beforeAll(async () => {
    owner = await createTestUserAndSession({
      email: `owner-${crypto.randomUUID()}@example.com`,
    });
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Invite Lifecycle Project",
          description: "For the invite lifecycle",
          gitUrl: "https://github.com/example/invite-lifecycle.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );
    projectId = project.id;
  });

  test("creates an invite and returns invite + inviteUrl", async () => {
    const { data, error } = await invites().post(
      { email: inviteeEmail, role: "write", restriction: "specific_email" },
      { headers: { ...owner.authHeaders } },
    );

    expect(error).toBeNull();
    expect(data?.invite).toMatchObject({
      projectId,
      email: inviteeEmail,
      role: "write",
      status: "pending",
    });
    expect(data?.inviteUrl).toContain("/invite/");
    inviteId = data?.invite.id ?? "";
    rawToken = data?.inviteUrl.split("/invite/")[1] ?? "";
  });

  test("lists the pending invite", async () => {
    const inviteList = await unwrapAsync(
      invites().get({ headers: { ...owner.authHeaders } }),
    );

    expect(inviteList.map((i) => i.id)).toContain(inviteId);
    expect(inviteList.every((i) => i.status === "pending")).toBe(true);
  });

  test("accepts the invite when the signed-in user's email matches", async () => {
    const invitee = await createTestUserAndSession({ email: inviteeEmail });

    const accepted = await unwrapAsync(
      apiClient.api["project-invites"]({ token: rawToken }).accept.post(
        undefined,
        { headers: { ...invitee.authHeaders } },
      ),
    );

    expect(accepted.status).toBe("accepted");
    expect(accepted.acceptedAt).not.toBeNull();
  });

  test("revokes a pending invite", async () => {
    const { invite } = await unwrapAsync(
      invites().post(
        {
          email: `revoke-${crypto.randomUUID()}@example.com`,
          role: "read",
          restriction: "specific_email",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );

    const revoked = await unwrapAsync(
      invites()({ inviteId: invite.id }).revoke.post(undefined, {
        headers: { ...owner.authHeaders },
      }),
    );

    expect(revoked).toMatchObject({ id: invite.id, status: "revoked" });
  });
});
