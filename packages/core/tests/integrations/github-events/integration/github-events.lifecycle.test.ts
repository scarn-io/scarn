import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { Elysia } from "elysia";
import { eq, inArray } from "drizzle-orm";
import { createUuidV7, type UuidV7 } from "@/common/contracts/uuid-v7";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { inboundEvents, projects, workItems } from "@/lib/db/schema";
import { runWithBackgroundTaskHost } from "@/lib/background-tasks";
import { GitHubAppProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import { processGitHubEvent } from "@/integrations/github-events/application/process-github-event";
import type { WorkItemRepo } from "@/work-items/work-item/application/work-item-repo";
import { sweepInboundEvents } from "@/integrations/inbound-events/application/sweep-inbound-events";
import {
  createGitHubIntegrationRoutes,
  githubEventProcessingDeps,
  GITHUB_EVENT_MAX_BODY_BYTES,
} from "@scarn/api/http/routes/github-integration";
import { createSlackEventsSweepRoutes } from "@scarn/api/http/routes/slack-events-sweep";

const secret = "durable-github-events-test";
const deliveries: string[] = [];
const projectIds: UuidV7[] = [];
const originalSecret = process.env["GITHUB_APP_WEBHOOK_SECRET"];
const originalSweepSecret = process.env["SLACK_EVENTS_SWEEP_CRON_SECRET"];
const context = () => createAppContext({
  slackAppConfig: () => null,
  workItemEvents: () => ({
    created: async () => {},
    closed: async () => {},
    labelsAdded: async () => {},
    mayHaveBecomeReady: async () => {},
  }),
});

beforeEach(() => {
  process.env["GITHUB_APP_WEBHOOK_SECRET"] = secret;
  process.env["SLACK_EVENTS_SWEEP_CRON_SECRET"] = secret;
});

afterEach(async () => {
  if (deliveries.length) {
    await getDb().delete(inboundEvents).where(inArray(inboundEvents.externalId, deliveries.splice(0)));
  }
  if (projectIds.length) {
    await getDb().delete(projects).where(inArray(projects.id, projectIds.splice(0)));
  }
  for (const [key, value] of [
    ["GITHUB_APP_WEBHOOK_SECRET", originalSecret],
    ["SLACK_EVENTS_SWEEP_CRON_SECRET", originalSweepSecret],
  ] as const) {
    if (value === undefined) Reflect.deleteProperty(process.env, key);
    else process.env[key] = value;
  }
});

const delivery = () => {
  const id = createUuidV7();
  deliveries.push(id);
  return id;
};

const signedRequest = (
  event: string,
  payload: Record<string, unknown>,
  deliveryId: string | null = delivery(),
) => {
  const body = JSON.stringify(payload);
  return new Request("http://localhost/integrations/github/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-github-event": event,
      ...(deliveryId ? { "x-github-delivery": deliveryId } : {}),
      "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
    },
    body,
  });
};

const rowFor = async (externalId: string) => {
  const [row] = await getDb().select().from(inboundEvents)
    .where(eq(inboundEvents.externalId, externalId));
  return row;
};

const project = async (installationId: string) => {
  const id = createUuidV7();
  projectIds.push(id);
  await getDb().insert(projects).values({
    id, name: "GitHub durable sync", slug: `github-${id}`,
    gitUrl: "https://github.com/acme/repo.git",
    createdByUserId: createUuidV7(), orgId: createUuidV7(),
  });
  await context().projectIntegrationRepo.create(GitHubAppProjectIntegration.rehydrate({
    id: createUuidV7(), projectId: id, installationId,
    scope: { repos: [{ id: 999, fullName: "acme/repo" }] },
    status: "active", lastSyncedAt: null, lastError: null, firstSyncHorizonDays: null,
  }));
  return id;
};

const issuePayload = (installationId: string) => ({
  action: "opened", installation: { id: Number(installationId) },
  repository: { id: 999, full_name: "acme/repo" },
  issue: {
    id: 1, node_id: "I_1", number: 42, title: "Durably received",
    body: "Raw payload", html_url: "https://github.com/acme/repo/issues/42",
    state: "open", labels: [], assignees: [],
    created_at: "2026-07-01T00:00:00Z", updated_at: "2026-07-01T00:00:00Z",
    provider_extension: { retained: true },
  },
});

describe("GitHub durable ingress and recovery", () => {
  test("stores raw signed payload once; rejects missing delivery and signatures; drops unsupported events", async () => {
    const app = new Elysia().use(createGitHubIntegrationRoutes(
      context(), undefined, async () => {},
    ));
    const id = delivery();
    const payload = issuePayload("12345");
    expect((await app.handle(signedRequest("issues", payload, id))).status).toBe(200);
    expect((await app.handle(signedRequest("issues", payload, id))).status).toBe(200);
    expect(await rowFor(id)).toMatchObject({
      source: "github", externalId: id, schemaVersion: 1, status: "received",
      payloadJson: {
        event: "issues", action: "opened", installationId: "12345",
        repo: { id: 999, fullName: "acme/repo" }, payload,
      },
    });
    expect((await app.handle(signedRequest("issues", payload, null))).status).toBe(400);
    const invalid = signedRequest("issues", payload, id);
    invalid.headers.set("x-hub-signature-256", "sha256=deadbeef");
    expect((await app.handle(invalid)).status).toBe(401);
    const unsupported = delivery();
    expect((await app.handle(signedRequest("push", {}, unsupported))).status).toBe(200);
    expect(await rowFor(unsupported)).toBeUndefined();
  });

  test("bounds streaming before storage with absent, forged and excessive Content-Length", async () => {
    const app = new Elysia().use(createGitHubIntegrationRoutes(context()));
    for (const declared of [null, "1", String(GITHUB_EVENT_MAX_BODY_BYTES + 1)]) {
      let cancelled = false;
      let pulls = 0;
      const request = new Request("http://localhost/integrations/github/webhook", {
        method: "POST",
        headers: {
          ...(declared === null ? {} : { "content-length": declared }),
          "x-github-event": "issues",
        },
        body: new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls += 1;
            controller.enqueue(new Uint8Array(64 * 1024));
          },
          cancel() { cancelled = true; },
        }),
      });
      expect((await app.handle(request)).status).toBe(413);
      if (declared !== String(GITHUB_EVENT_MAX_BODY_BYTES + 1)) {
        expect(cancelled).toBe(true);
        expect(pulls).toBeLessThanOrEqual(19);
      } else {
        await request.body?.cancel();
      }
    }
    const body = JSON.stringify({
      padding: "x".repeat(GITHUB_EVENT_MAX_BODY_BYTES - JSON.stringify({ padding: "" }).length),
    });
    expect(new TextEncoder().encode(body).byteLength).toBe(GITHUB_EVENT_MAX_BODY_BYTES);
    expect((await app.handle(new Request("http://localhost/integrations/github/webhook", {
      method: "POST",
      headers: {
        "x-github-event": "ping",
        "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`,
      },
      body,
    }))).status).toBe(200);
  });

  test("sweep recovers a lost background task without Slack configuration or any matching project", async () => {
    const appContext = context();
    const id = delivery();
    const app = new Elysia()
      .use(createGitHubIntegrationRoutes(appContext, undefined, async () => {}))
      .use(createSlackEventsSweepRoutes(appContext));
    await app.handle(signedRequest("workflow_run", {
      action: "completed", installation: { id: 12345 },
      repository: { id: 999, full_name: "acme/repo" }, workflow_run: { conclusion: "failure" },
    }, id));
    await getDb().update(inboundEvents).set({
      receivedAt: new Date(Date.now() - 180_000),
    }).where(eq(inboundEvents.externalId, id));
    const result = await app.handle(new Request(
      "http://localhost/internal/integrations/slack/events/sweep",
      { method: "POST", headers: { authorization: `Bearer ${secret}` } },
    ));
    expect(result.status).toBe(200);
    expect(await rowFor(id)).toMatchObject({ status: "processed" });
  });

  test("isolates two-project issue sync failures and recovers by sweep without replaying successful writes", async () => {
    const installationId = String(Date.now());
    const first = await project(installationId);
    const second = await project(installationId);
    const appContext = context();
    const id = delivery();
    const app = new Elysia().use(createGitHubIntegrationRoutes(
      appContext, undefined, async () => {},
    ));
    await app.handle(signedRequest("issues", issuePayload(installationId), id));
    const row = await rowFor(id);
    if (!row) throw new Error("Missing durable delivery");
    let failFirst = true;
    const created: string[] = [];
    const deps = githubEventProcessingDeps(appContext);
    const workItemRepo = Object.create(appContext.workItemRepo) as WorkItemRepo;
    workItemRepo.saveManyIfSourceNewer = async (entities, tx) => {
      if (failFirst && entities[0]?.projectId === first) throw new Error("retryable outage");
      return appContext.workItemRepo.saveManyIfSourceNewer(entities, tx);
    };
    deps.issueSync = {
      ...deps.issueSync,
      workItemEvents: {
        ...deps.issueSync.workItemEvents,
        created: (ids) => {
          created.push(...ids);
          return Promise.resolve();
        },
      },
      workItemRepo,
    };
    let failure: unknown;
    try { await processGitHubEvent(row.id as UuidV7, deps); }
    catch (error) { failure = error; }
    expect(failure).toBeInstanceOf(AggregateError);
    expect(await rowFor(id)).toMatchObject({ status: "received" });
    const saved = () => getDb().select().from(workItems).where(inArray(workItems.projectId, [first, second]));
    expect(await saved()).toMatchObject([{ projectId: second, title: "Durably received" }]);
    expect(created).toHaveLength(1);
    failFirst = false;
    await getDb().update(inboundEvents).set({
      receivedAt: new Date(Date.now() - 180_000),
    }).where(eq(inboundEvents.externalId, id));
    await sweepInboundEvents({ limit: 500 }, {
      inboundEventRepo: appContext.inboundEventRepo,
      timeProvider: appContext.timeProvider,
      sources: [{ source: "github", process: (eventId) => processGitHubEvent(eventId, deps) }],
    });
    expect(await saved()).toHaveLength(2);
    expect(created).toHaveLength(2);
    expect(await rowFor(id)).toMatchObject({ status: "processed" });
  });

  test("background processing uses the shared durable lifecycle", async () => {
    const tasks: Promise<unknown>[] = [];
    const app = new Elysia().use(createGitHubIntegrationRoutes(context()));
    const id = delivery();
    const response = await runWithBackgroundTaskHost({
      waitUntil: (task) => { tasks.push(task); },
    }, () => app.handle(signedRequest("issues", issuePayload("12345"), id)));
    expect(response.status).toBe(200);
    expect(tasks).toHaveLength(1);
    await Promise.all(tasks);
    expect(await rowFor(id)).toMatchObject({ status: "processed" });
  });

  test("a malformed issue is terminal rather than retried indefinitely", async () => {
    const installationId = String(Date.now());
    await project(installationId);
    const appContext = context();
    const app = new Elysia().use(createGitHubIntegrationRoutes(appContext, undefined, async () => {}));
    const id = delivery();
    await app.handle(signedRequest("issues", {
      ...issuePayload(installationId), issue: { title: "Missing issue identity" },
    }, id));
    const row = await rowFor(id);
    if (!row) throw new Error("Missing durable delivery");
    const deps = githubEventProcessingDeps(appContext);
    expect(await processGitHubEvent(row.id as UuidV7, deps)).toBe("failed");
    expect(await rowFor(id)).toMatchObject({ status: "failed", reason: "invalid_issue" });
    expect(await processGitHubEvent(row.id as UuidV7, deps)).toBe("skipped");
  });

  test("repository-removal and deletion deliveries preserve installation lifecycle handling", async () => {
    const installationId = String(Date.now());
    const projectId = await project(installationId);
    const appContext = context();
    const app = new Elysia().use(createGitHubIntegrationRoutes(appContext));
    const deliver = async (event: string, payload: Record<string, unknown>) => {
      const tasks: Promise<unknown>[] = [];
      const response = await runWithBackgroundTaskHost({
        waitUntil: (task) => { tasks.push(task); },
      }, () => app.handle(signedRequest(event, payload)));
      await Promise.all(tasks);
      expect(response.status).toBe(200);
    };
    await deliver("installation", {
      action: "created", installation: {
        id: Number(installationId), account: { login: "acme", type: "Organization" },
        permissions: { issues: "read" }, events: ["issues"],
      },
    });
    expect(await appContext.githubInstallationRepo.findByInstallationId(installationId)).not.toBeNull();
    await deliver("installation_repositories", {
      action: "removed", installation: { id: Number(installationId) },
      repositories_removed: [{ id: 999 }],
    });
    expect(await appContext.projectIntegrationRepo.listByProjectId(projectId)).toEqual([]);
    await deliver("installation", {
      action: "deleted", installation: { id: Number(installationId) },
    });
    expect(await appContext.githubInstallationRepo.findByInstallationId(installationId)).toBeNull();
  });
});
