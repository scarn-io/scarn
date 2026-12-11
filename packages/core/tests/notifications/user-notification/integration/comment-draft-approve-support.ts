/**
 * Shared fixtures for the `work-item-comment-draft.approve*.test.ts` files:
 * one statically-built app, a `ProviderCase` per work-item platform (its
 * integration, work item, approver credential and faked comment post), and
 * helpers to seed a pending `work_item_platform_comment` draft through the
 * real signal pipeline and inspect the resulting deliveries.
 *
 * GitHub and Bitbucket posts are faked by reassigning `globalThis.fetch`;
 * Jira's `postJiraIssueComment` is replaced via `mock.module`
 * (`comment-draft-jira-fetch-support.ts`), which patches the module's live
 * bindings, so the statically-imported app sees the mock. Both are
 * process-global: consuming files run serially, call
 * `useGithubRelationshipsTestEnv()` (restores `fetch`) and
 * `uninstallJiraCommentClientMock()` in `afterEach`.
 */
import { expect } from "bun:test";
import { eq } from "drizzle-orm";
import { createApp } from "@scarn/api/app";
import { createAppContext } from "@/lib/di";
import { getDb } from "@/lib/db";
import { secrets } from "@/lib/db/schema";
import { parseUuidV7 } from "@/common/contracts/uuid-v7";
import { DrizzleUserNotificationRepo } from "@/notifications/user-notification/infra/drizzle-user-notification-repo";
import { DrizzleNotificationDeliveryRepo } from "@/notifications/notification-delivery/infra/drizzle-notification-delivery-repo";
import { fixedTimeProvider, unwrapAsync } from "tests/utils";
import { createScarnTreaty } from "tests/treaty";
import {
  createSecretsTestUser,
  jiraApiKeyInput,
  SECRETS_TEST_NOW,
} from "tests/secrets/secret/integration/secret-test-support";
import { makeCommentDraftFetchImpl } from "./comment-draft-github-fetch-support";
import {
  installJiraCommentClientMock,
  MOCKED_JIRA_COMMENT_ID,
} from "./comment-draft-jira-fetch-support";
import {
  emitNotificationSignal,
  findPendingDraftByBody,
} from "./emit-notification-signal-support";

type AuthHeaders = { authorization: string };
export type Owner = Awaited<ReturnType<typeof createSecretsTestUser>>;
type PostedRequest = { url: string; authorization: string };
type PostOutcome = "ok" | "rejected";

export const JIRA_BASE_URL = "https://acme.atlassian.net";

export const userNotificationRepo = new DrizzleUserNotificationRepo();
export const notificationDeliveryRepo = new DrizzleNotificationDeliveryRepo();
export const apiClient = createScarnTreaty(
  createApp(
    createAppContext({
      timeProvider: fixedTimeProvider(SECRETS_TEST_NOW),
      userNotificationRepo,
      notificationDeliveryRepo,
    }),
  ),
);

const toUrl = (input: string | URL | Request): string =>
  input instanceof Request ? input.url : input.toString();

/** Installs `inner` as `globalThis.fetch`, recording every non-token call. */
const recordFetch = (
  inner: (url: string, init?: RequestInit) => Promise<Response>,
): PostedRequest[] => {
  const requests: PostedRequest[] = [];
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = toUrl(input);
    if (!url.includes("/access_tokens")) {
      requests.push({
        url,
        authorization: new Headers(init?.headers).get("authorization") ?? "",
      });
    }
    return inner(url, init);
  }) as unknown as typeof fetch;
  return requests;
};

const jsonResponse = (body: object, status: number) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    }),
  );

type WorkItemInput = {
  platform: "github" | "jira" | "bitbucket" | "scarn";
  platformId: string | null;
  platformKey: string;
  fields: Record<string, string | number> | null;
};

export type ProviderCase = {
  name: string;
  gitUrl: string;
  integrations: Array<Record<string, unknown>>;
  workItem: WorkItemInput;
  credential: Record<string, string> | undefined;
  /** Fakes the outbound comment post; returns what was posted. */
  stubPost: (outcome: PostOutcome) => Promise<() => unknown[]>;
  expectedPosts: unknown[];
  externalCommentId: string | null;
  externalCommentUrl: string | null;
};

export const githubApp: ProviderCase = {
  name: "github_app",
  gitUrl: "https://github.com/example/test-project.git",
  integrations: [
    {
      kind: "github_app",
      installationId: "999",
      externalScope: { repos: [{ id: 1, fullName: "acme-org/widgets" }] },
    },
  ],
  workItem: {
    platform: "github",
    platformId: null,
    platformKey: "acme-org/widgets#42",
    fields: { repository: "acme-org/widgets", number: 42 },
  },
  credential: undefined,
  stubPost: (outcome) => {
    const inner = makeCommentDraftFetchImpl({
      owner: "acme-org",
      repo: "widgets",
      issueNumber: 42,
      commentPostShouldFail: outcome === "rejected",
    });
    const requests = recordFetch((url, init) => inner(url, init));
    return Promise.resolve(() => requests);
  },
  expectedPosts: [
    {
      url: expect.stringContaining(
        "/repos/acme-org/widgets/issues/42/comments",
      ) as string,
      authorization: expect.stringContaining("installation-token") as string,
    },
  ],
  externalCommentId: "12345",
  externalCommentUrl:
    "https://github.com/acme-org/widgets/issues/42#issuecomment-12345",
};

export const githubToken: ProviderCase = {
  name: "github_token",
  gitUrl: "https://gitlab.com/x/y.git",
  integrations: [
    {
      kind: "github_token",
      externalScope: {
        repos: [{ id: 1, fullName: "acme-org/private-gadgets" }],
      },
    },
  ],
  workItem: {
    platform: "github",
    platformId: null,
    platformKey: "acme-org/private-gadgets#7",
    fields: { repository: "acme-org/private-gadgets", number: 7 },
  },
  credential: { token: "ghp_mine" },
  stubPost: (outcome) => {
    const requests = recordFetch((url) => {
      if (!url.includes("/comments")) {
        throw new Error(`Unexpected fetch to ${url}`);
      }
      return outcome === "ok"
        ? jsonResponse(
            {
              id: 777,
              html_url: "https://github.com/acme-org/private-gadgets/issues/7",
            },
            201,
          )
        : jsonResponse({ message: "Bad credentials" }, 401);
    });
    return Promise.resolve(() => requests);
  },
  expectedPosts: [
    {
      url: expect.stringContaining("/comments") as string,
      authorization: expect.stringContaining("ghp_mine") as string,
    },
  ],
  externalCommentId: "777",
  externalCommentUrl: "https://github.com/acme-org/private-gadgets/issues/7",
};

export const bitbucket: ProviderCase = {
  name: "bitbucket",
  gitUrl: "https://bitbucket.org/acme/gadgets.git",
  integrations: [
    {
      kind: "bitbucket",
      externalScope: {
        repos: [
          { workspace: "acme", slug: "gadgets", fullName: "acme/gadgets" },
        ],
      },
    },
  ],
  workItem: {
    platform: "bitbucket",
    platformId: "acme/gadgets#7",
    platformKey: "acme/gadgets#7",
    fields: { repository: "acme/gadgets", number: 7 },
  },
  credential: { email: "me@acme.test", apiToken: "bb-mine" },
  stubPost: (outcome) => {
    const requests = recordFetch((url) => {
      if (!url.startsWith("https://api.bitbucket.org/2.0/repositories/")) {
        throw new Error(`Unexpected fetch to ${url}`);
      }
      return outcome === "ok"
        ? jsonResponse(
            {
              id: 555,
              links: {
                html: {
                  href: "https://bitbucket.org/acme/gadgets/issues/7#comment-555",
                },
              },
            },
            201,
          )
        : jsonResponse({ type: "error" }, 401);
    });
    return Promise.resolve(() => requests);
  },
  expectedPosts: [
    {
      url: "https://api.bitbucket.org/2.0/repositories/acme/gadgets/issues/7/comments",
      authorization: `Basic ${Buffer.from("me@acme.test:bb-mine").toString("base64")}`,
    },
  ],
  externalCommentId: "555",
  externalCommentUrl: "https://bitbucket.org/acme/gadgets/issues/7#comment-555",
};

export const jira: ProviderCase = {
  name: "jira",
  gitUrl: "https://github.com/example/test-project.git",
  integrations: [
    {
      kind: "jira",
      externalScope: { baseUrl: JIRA_BASE_URL, projectKeys: ["PROJ"] },
    },
  ],
  workItem: {
    platform: "jira",
    platformId: null,
    platformKey: "PROJ-123",
    fields: null,
  },
  credential: { email: "approver@acme.com", apiKey: "test-jira-api-key" },
  stubPost: async (outcome) => {
    const { calls } = await installJiraCommentClientMock({
      shouldFail: outcome === "rejected",
      failureStatus: 401,
    });
    return () => calls;
  },
  expectedPosts: [
    expect.objectContaining({
      baseUrl: JIRA_BASE_URL,
      email: "approver@acme.com",
      apiToken: "test-jira-api-key",
      issueKey: "PROJ-123",
    }),
  ],
  externalCommentId: MOCKED_JIRA_COMMENT_ID,
  externalCommentUrl: `${JIRA_BASE_URL}/browse/PROJ-123?focusedCommentId=${MOCKED_JIRA_COMMENT_ID}`,
};

export const manual: ProviderCase = {
  name: "no external platform (scarn)",
  gitUrl: "https://github.com/example/test-project.git",
  integrations: [],
  workItem: {
    platform: "scarn",
    platformId: null,
    platformKey: `manual-${crypto.randomUUID()}`,
    fields: null,
  },
  credential: undefined,
  stubPost: () => {
    const requests = recordFetch((url) => {
      throw new Error(`Unexpected fetch to ${url}`);
    });
    return Promise.resolve(() => requests);
  },
  expectedPosts: [],
  externalCommentId: null,
  externalCommentUrl: null,
};

export const createProject = async (
  owner: Owner,
  gitUrl: string,
  integrations: Array<Record<string, unknown>>,
) => {
  const project = await unwrapAsync(
    apiClient.api.projects.post(
      {
        name: "Comment Draft Approve Project",
        description: "Project for comment draft approve tests",
        gitUrl,
      },
      { headers: owner.authHeaders },
    ),
  );
  for (const integration of integrations) {
    await unwrapAsync(
      apiClient.api
        .projects({ projectId: project.id })
        .integrations.post(integration as never, {
          headers: owner.authHeaders,
        }),
    );
  }
  return parseUuidV7(project.id);
};

export const createWorkItem = async (
  owner: Owner,
  projectId: string,
  input: WorkItemInput,
) => {
  const workItem = await unwrapAsync(
    apiClient.api["work-items"].post(
      {
        projectId,
        ...input,
        url: null,
        title: `Work item ${input.platformKey}`,
        description: "Repro steps",
        sourceCreatedAt: null,
        sourceUpdatedAt: null,
      },
      { headers: owner.authHeaders },
    ),
  );
  return parseUuidV7(workItem.id);
};

export const seedDraft = async (
  owner: Owner,
  projectId: string,
  workItemId: string,
) => {
  const body = `Draft ${crypto.randomUUID()}`;
  await emitNotificationSignal({
    apiClient,
    authHeaders: owner.authHeaders,
    projectId: parseUuidV7(projectId),
    workItemId: parseUuidV7(workItemId),
    items: [
      {
        kind: "status_update",
        body,
        suggestedChannels: ["work_item_platform_comment"],
      },
    ],
  });
  const draft = await findPendingDraftByBody(
    apiClient,
    owner.authHeaders,
    parseUuidV7(workItemId),
    body,
  );
  return draft.notification.id;
};

/** A project, work item and pending draft for `provider`. */
export const seedProviderDraft = async (provider: ProviderCase) => {
  const owner = await createSecretsTestUser();
  const projectId = await createProject(
    owner,
    provider.gitUrl,
    provider.integrations,
  );
  const workItemId = await createWorkItem(owner, projectId, provider.workItem);
  const notificationId = await seedDraft(owner, projectId, workItemId);
  return { owner, projectId, workItemId, notificationId };
};

/** Untyped body so invalid shapes can be sent to check the 422s. */
export const approve = (
  notificationId: string,
  body: Record<string, unknown>,
  headers: AuthHeaders,
) =>
  apiClient.api["work-item-comment-drafts"]({
    notificationId,
  }).approve.post(body as never, { headers });

export const loadDeliveries = async (notificationId: string) => {
  const deliveries = await notificationDeliveryRepo.listByNotificationId(
    parseUuidV7(notificationId),
  );
  return {
    deliveries,
    commentDelivery: deliveries.find(
      (d) => d.channel === "work_item_platform_comment",
    ),
    inAppDelivery: deliveries.find((d) => d.channel === "in_app"),
  };
};

export const notificationStatus = async (notificationId: string) =>
  (await userNotificationRepo.load(parseUuidV7(notificationId)))?.status;

export const loadSecretRow = async (secretId: string) => {
  const [row] = await getDb()
    .select()
    .from(secrets)
    .where(eq(secrets.id, parseUuidV7(secretId)));
  return row;
};

export const saveJiraSecret = async (
  owner: Owner,
  overrides: Parameters<typeof jiraApiKeyInput>[0] = {},
) =>
  unwrapAsync(
    apiClient.api.me.secrets.post(jiraApiKeyInput(overrides), {
      headers: owner.authHeaders,
    }),
  );
