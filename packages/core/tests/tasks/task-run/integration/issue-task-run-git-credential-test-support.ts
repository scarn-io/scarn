import { expect } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AppContext } from "@/lib/di";
import { CoreError } from "@/lib/errors";
import { GitHubInstallationEntity } from "@/integrations/github-installation/domain/github-installation-entity";
import { GitHubAppProjectIntegration } from "@/integrations/project-integration/domain/project-integration-entity";
import type { GitHubInstallationGrants } from "@/integrations/github-installation/contracts/github-installation-grants";

export const { privateKey: TEST_APP_PRIVATE_KEY } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

export const CONTENTS_WRITE: GitHubInstallationGrants = {
  permissions: { contents: "write", metadata: "read", issues: "write" },
  events: ["issues"],
};

type MintCall = { url: string; body: object | null };

const requestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
};

/** A fake GitHub that records each access-token request and answers it. */
export const fakeGitHub = () => {
  const calls: MintCall[] = [];
  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: requestUrl(input),
      body:
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as object)
          : null,
    });
    return Promise.resolve(
      new Response(
        JSON.stringify({
          token: "ghs_minted",
          expires_at: "2026-11-02T13:00:00.000Z",
        }),
        { status: 201, headers: { "content-type": "application/json" } },
      ),
    );
  }) as typeof fetch;
  return { calls, fetchImpl };
};

/** Expects `promise` to reject with a `CoreError` of `status` (and `code`, if given). */
export const expectCoreError = async (
  promise: Promise<object>,
  status: number,
  code?: string,
) => {
  let error: unknown = null;
  try {
    await promise;
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(CoreError);
  expect(error).toMatchObject({ status, ...(code ? { code } : {}) });
};

/** An installation of the App seen by `selectedRepositories` `repos`. */
export const seedGitHubInstallation = async (
  appContext: AppContext,
  input: {
    installationId: string;
    accountLogin: string;
    repos: { id: number; fullName: string }[];
    grants: GitHubInstallationGrants | null;
    installedByUserId: UuidV7 | null;
  },
) =>
  await appContext.githubInstallationRepo.upsert(
    GitHubInstallationEntity.create({
      installationId: input.installationId,
      accountLogin: input.accountLogin,
      accountType: "Organization",
      targetType: "selected",
      selectedRepositories: input.repos,
      grants: input.grants,
      installedByUserId: input.installedByUserId,
    }),
  );

/** A `github_app` integration of `projectId` covering `repos`. */
export const linkGitHubAppIntegration = async (
  appContext: AppContext,
  projectId: UuidV7,
  installationId: string,
  repos: { id: number; fullName: string }[],
) =>
  await appContext.projectIntegrationRepo.create(
    GitHubAppProjectIntegration.create({
      projectId,
      installationId,
      scope: { repos },
    }),
  );
