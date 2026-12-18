import { describe, expect } from "bun:test";
import { createApp } from "@scarn/api/app";
import { createAppContext } from "@/lib/di";
import { concurrentTest, fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createScarnTreaty } from "tests/treaty";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";

describe("notifications for a fresh project", () => {
  const app = createApp(
    createAppContext({
      timeProvider: fixedTimeProvider(new Date("2026-04-22T12:00:00.000Z")),
    }),
  );
  const apiClient = createScarnTreaty(app);

  concurrentTest("lists no notifications without configuration", async () => {
    const owner = await createTestUserAndSession({
      email: `notifications-empty-${crypto.randomUUID()}@example.com`,
    });
    const project = await unwrapAsync(
      apiClient.api.projects.post(
        {
          name: "Notification Project",
          description: "Project for empty notification coverage",
          gitUrl: "https://github.com/example/test-project.git",
        },
        { headers: { ...owner.authHeaders } },
      ),
    );

    const notifications = await unwrapAsync(
      apiClient.api
        .projects({ projectId: project.id })
        .notifications.get({ headers: { ...owner.authHeaders } }),
    );

    expect(notifications).toEqual([]);
  });

  concurrentTest("does not mount the removed notification rule endpoints", () => {
    expect(
      app.routes.filter(
        (route) => route.path === "/api/projects/:projectId/notification-rules",
      ),
    ).toEqual([]);
  });
});
