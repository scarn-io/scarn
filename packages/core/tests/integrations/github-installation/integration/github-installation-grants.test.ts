import { afterEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { createAppContext } from "@/lib/di";
import { createApp } from "@scarn/api/app";
import { DrizzleGitHubInstallationRepo } from "@/integrations/github-installation/infra/drizzle-github-installation-repo";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { runWithBackgroundTaskHost } from "@/lib/background-tasks";

describe("signed GitHub installation grant lifecycle", () => {
  const repo = new DrizzleGitHubInstallationRepo();
  const ids: string[] = [];
  const secret = "installation-grants-test-secret";
  const previousSecret = process.env["GITHUB_APP_WEBHOOK_SECRET"];

  afterEach(async () => {
    for (const id of ids.splice(0)) await repo.deleteByInstallationId(id);
    if (previousSecret === undefined)
      Reflect.deleteProperty(process.env, "GITHUB_APP_WEBHOOK_SECRET");
    else process.env["GITHUB_APP_WEBHOOK_SECRET"] = previousSecret;
  });

  test("created stores grants; new_permissions_accepted replaces them without losing ownership", async () => {
    process.env["GITHUB_APP_WEBHOOK_SECRET"] = secret;
    const app = createApp(createAppContext());
    const id = String(Date.now());
    ids.push(id);
    const deliver = async (
      action: string,
      permissions: Record<string, string>,
      events: string[],
    ) => {
      const rawBody = JSON.stringify({
        action,
        installation: {
          id: Number(id),
          account: { login: "example", type: "Organization" },
          repository_selection: "selected",
          permissions,
          events,
        },
      });
      const tasks: Promise<unknown>[] = [];
      const response = await runWithBackgroundTaskHost({
        waitUntil: (task) => { tasks.push(task); },
      }, () => app.handle(
        new Request("http://localhost/api/integrations/github/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-github-event": "installation",
            "x-github-delivery": createUuidV7(),
            "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`,
          },
          body: rawBody,
        }),
      ));
      await Promise.all(tasks);
      return response;
    };

    expect(
      (await deliver("created", { issues: "write" }, ["issues"])).status,
    ).toBe(200);
    const created = await repo.findByInstallationId(id);
    expect(created?.grants).toEqual({
      permissions: { issues: "write" },
      events: ["issues"],
    });
    if (!created) throw new Error("Installation was not created");
    const ownerId = createUuidV7();
    const selectedRepositories = [{ id: 101, fullName: "example/project" }];
    await repo.upsert(
      created.withMetadata({
        accountLogin: created.accountLogin,
        accountType: created.accountType,
        targetType: created.targetType,
        selectedRepositories,
        installedByUserId: ownerId,
      }),
    );
    const permissions = {
      issues: "write",
      actions: "read",
      checks: "read",
      pull_requests: "read",
    };
    const events = [
      "issues",
      "issue_comment",
      "pull_request",
      "workflow_run",
      "check_suite",
      "check_run",
    ];
    expect(
      (await deliver("new_permissions_accepted", permissions, events)).status,
    ).toBe(200);
    const updated = await repo.findByInstallationId(id);
    expect(updated?.id).toBe(created.id);
    expect(updated?.grants).toEqual({ permissions, events });
    expect(updated?.installedByUserId).toBe(ownerId);
    expect(updated?.selectedRepositories).toEqual(selectedRepositories);
  });
});
