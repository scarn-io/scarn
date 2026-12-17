import { signGitHubAppJwt } from "./github-app-jwt";

export type MintInstallationTokenInput = {
  appId: string;
  privateKey: string;
  installationId: string;
  /** Narrows the token to these repositories (GitHub's `repository_ids`). */
  repositoryIds?: number[] | undefined;
  /** Narrows the token to these permissions, e.g. `{ contents: "read" }`. */
  permissions?: Record<string, "read" | "write"> | undefined;
  now?: Date;
  fetchImpl?: typeof fetch;
};

export type InstallationToken = {
  token: string;
  expiresAt: Date;
};

type InstallationTokenResponseBody = {
  token?: string;
  expires_at?: string;
  message?: string;
};

export class GitHubInstallationTokenError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "GitHubInstallationTokenError";
  }
}

const requestBody = (
  repositoryIds: number[] | undefined,
  permissions: Record<string, "read" | "write"> | undefined,
): string | undefined => {
  if (repositoryIds === undefined && permissions === undefined) {
    return undefined;
  }
  return JSON.stringify({
    ...(repositoryIds === undefined ? {} : { repository_ids: repositoryIds }),
    ...(permissions === undefined ? {} : { permissions }),
  });
};

export const mintGitHubInstallationToken = async ({
  appId,
  privateKey,
  installationId,
  repositoryIds,
  permissions,
  now = new Date(),
  fetchImpl = fetch,
}: MintInstallationTokenInput): Promise<InstallationToken> => {
  const jwt = signGitHubAppJwt({ appId, privateKey, now });
  const body = requestBody(repositoryIds, permissions);
  const response = await fetchImpl(
    `https://api.github.com/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${jwt}`,
        "x-github-api-version": "2022-11-28",
        "user-agent": "scarn",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body }),
    },
  );

  if (!response.ok) {
    const errorBody = (await response
      .json()
      .catch(() => null)) as InstallationTokenResponseBody | null;
    throw new GitHubInstallationTokenError(
      `GitHub returned ${String(response.status)} while minting installation token` +
        (errorBody?.message ? `: ${errorBody.message}` : ""),
      response.status,
    );
  }

  const responseBody = (await response.json()) as InstallationTokenResponseBody;
  if (!responseBody.token || !responseBody.expires_at) {
    throw new GitHubInstallationTokenError(
      "GitHub installation token response missing token or expires_at",
      response.status,
    );
  }

  return {
    token: responseBody.token,
    expiresAt: new Date(responseBody.expires_at),
  };
};
