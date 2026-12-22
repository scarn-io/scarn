import { sql } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import type { PlanId } from "@/billing/plan/contracts/plan-contracts";
import { currentBillingPeriod } from "@/billing/usage-meter/domain/billing-period";
import { UsageMeter } from "@/billing/usage-meter/domain/usage-meter-entity";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { getDb } from "@/lib/db";
import { projectFiles } from "@/lib/db/schema";
import type { TimeProvider } from "@/lib/time-provider";
import { createTestUserAndSession } from "tests/projects/project/integration/auth-test-utils";
import { createFilesTestHarness } from "./project-file-test-support";

export type Headers = { authorization: string };
export type Reply = { status: number; body: Record<string, unknown> };
type JsonBody = Record<string, unknown>;

export const FILES_ROUTES_BASE_URL = "http://localhost/api";

/** The Files harness behind the real app, called over HTTP as people. */
export const createFilesRoutesHarness = (timeProvider: TimeProvider) => {
  const harness = createFilesTestHarness(timeProvider);
  const api = createApp(harness.appContext);
  const period = currentBillingPeriod(timeProvider.now());

  const call = async (
    method: string,
    url: string,
    headers: Headers,
    body?: JsonBody,
  ): Promise<Reply> => {
    const response = await api.handle(
      new Request(url, {
        method,
        headers: {
          ...headers,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as JsonBody) : {},
    };
  };

  /** A new user, a project they own and their org's meter on `planId`. */
  const newOwnerProject = async (
    label: string,
    planId: PlanId = "free",
    storageBytes = 0,
  ): Promise<{ projectId: UuidV7; headers: Headers }> => {
    const user = await createTestUserAndSession({
      email: `files-routes-${label}-${crypto.randomUUID()}@example.com`,
    });
    const created = await call(
      "POST",
      `${FILES_ROUTES_BASE_URL}/projects`,
      user.authHeaders,
      {
        name: `Files routes ${label} ${crypto.randomUUID()}`,
        description: null,
        gitUrl: "https://github.com/example/files.git",
      },
    );
    const id = created.body["id"] as UuidV7;
    const project = await harness.appContext.projectRepo.load(id);
    if (!project) {
      throw new Error("Expected the project to exist");
    }
    await harness.appContext.usageMeterRepo.save(
      UsageMeter.rehydrate({
        orgId: project.orgId,
        period,
        planId,
        writes: 0,
        reads: 0,
        storageBytes,
        signalTokens: 0,
      }),
    );
    return { projectId: id, headers: user.authHeaders };
  };

  /** Inserts `count` empty files under `folder` straight into the table. */
  const fill = async (projectId: string, folder: string, count: number) => {
    await getDb().execute(sql`
      insert into ${projectFiles}
        (id, project_id, path, revision, object_key, size_bytes, content_type, kind, created_at, updated_at)
      select gen_random_uuid(), ${projectId}, ${folder} || '/f' || n || '.txt', 1,
        'files/x/' || n, 0, 'text/plain', 'generic', now(), now()
      from generate_series(1, ${count}) as n
    `);
  };

  return { ...harness, call, newOwnerProject, fill };
};
