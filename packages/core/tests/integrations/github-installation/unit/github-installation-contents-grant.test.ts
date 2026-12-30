import { describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { readStoredGitHubInstallationGrants } from "@/integrations/github-installation/contracts/github-installation-grants-stored";
import { installationGrantsContents } from "@/integrations/github-installation/contracts/github-installation-grants";
import { mintGitHubInstallationToken } from "@/integrations/github-installation/infra/mint-installation-token";
import current from "../fixtures/grants-v1.json";
import withContents from "../fixtures/grants-v1-contents.json";

const { privateKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

const recordingFetch = () => {
  const requests: RequestInit[] = [];
  const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(init ?? {});
    return Promise.resolve(
      new Response(
        JSON.stringify({
          token: "ghs_test",
          expires_at: "2026-12-12T13:00:00.000Z",
        }),
        { status: 201 },
      ),
    );
  }) as typeof fetch;
  return { requests, fetchImpl };
};

describe("GitHub installation contents grant", () => {
  test("an old row without contents still reads, and has no contents grant", () => {
    const read = readStoredGitHubInstallationGrants(
      current.schemaVersion,
      current,
    );
    expect(read.success).toBe(true);
    if (!read.success) return;
    expect(installationGrantsContents(read.value, "read")).toBe(false);
    expect(installationGrantsContents(read.value, "write")).toBe(false);
  });

  test("a row with contents: write reads and grants read and write", () => {
    const read = readStoredGitHubInstallationGrants(
      withContents.schemaVersion,
      withContents,
    );
    expect(read).toEqual({ success: true, value: withContents.grantsJson });
    if (!read.success) return;
    expect(installationGrantsContents(read.value, "read")).toBe(true);
    expect(installationGrantsContents(read.value, "write")).toBe(true);
  });

  test("contents: read grants read only; unknown grants grant nothing", () => {
    const grants = { permissions: { contents: "read" }, events: [] };
    expect(installationGrantsContents(grants, "read")).toBe(true);
    expect(installationGrantsContents(grants, "write")).toBe(false);
    expect(installationGrantsContents(null, "read")).toBe(false);
  });
});

describe("mintGitHubInstallationToken body", () => {
  test("sends no body when unscoped", async () => {
    const { requests, fetchImpl } = recordingFetch();
    await mintGitHubInstallationToken({
      appId: "1",
      privateKey,
      installationId: "42",
      fetchImpl,
    });
    expect(requests[0]?.body).toBeUndefined();
  });

  test("sends repository_ids and permissions when given", async () => {
    const { requests, fetchImpl } = recordingFetch();
    await mintGitHubInstallationToken({
      appId: "1",
      privateKey,
      installationId: "42",
      repositoryIds: [7],
      permissions: { contents: "write" },
      fetchImpl,
    });
    const body = requests[0]?.body;
    expect(typeof body).toBe("string");
    expect(JSON.parse(body as string)).toEqual({
      repository_ids: [7],
      permissions: { contents: "write" },
    });
  });
});
