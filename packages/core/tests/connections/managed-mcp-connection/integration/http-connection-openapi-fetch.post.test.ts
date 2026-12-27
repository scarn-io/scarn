/**
 * `POST /projects/:projectId/http-connections/openapi-fetch` (ADR 0040,
 * decision 20): the web app's OpenAPI import reads a spec through Scarn.
 * Hostnames resolve through a stand-in resolver; requests to the public
 * one go to a local fake.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "@scarn/api/app";
import { getBetterAuthTrustedOrigins } from "@scarn/identity";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { GuardedOpenApiSpecFetcher } from "@/connections/managed-mcp-connection/infra/guarded-openapi-spec-fetcher";
import { createAppContext } from "@/lib/di";
import {
  addWriteMember,
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { createScarnTreaty } from "tests/treaty";
import { unwrapAsync } from "tests/utils";

const SPEC = JSON.stringify({
  openapi: "3.0.3",
  info: { title: "Acme", version: "1" },
  paths: {},
});
const MAX_BYTES = 1024;

const startFakeHost = () => {
  const paths: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request): Response => {
      const url = new URL(request.url);
      paths.push(url.pathname);
      if (url.pathname === "/openapi.json") {
        return new Response(SPEC, {
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname === "/huge.json") {
        return new Response("x".repeat(MAX_BYTES * 2));
      }
      if (url.pathname === "/moved.json") {
        return new Response(null, {
          status: 302,
          headers: { location: "/openapi.json" },
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  return { server, paths, origin: `http://127.0.0.1:${String(server.port)}` };
};

describe("fetching an OpenAPI spec for the web import", () => {
  const host = startFakeHost();
  const fetcher = new GuardedOpenApiSpecFetcher({
    maxBytes: MAX_BYTES,
    transport: {
      resolveHost: async (hostname) => {
        await Promise.resolve();
        if (hostname === "specs.example.com") return ["93.184.215.14"];
        if (hostname === "internal.example.com") return ["10.0.0.7"];
        throw new Error("ENOTFOUND");
      },
      fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(input instanceof Request ? input.url : input);
        return await fetch(new URL(url.pathname, host.origin), init);
      }) as typeof fetch,
    },
  });
  const apiClient = createScarnTreaty(
    createApp(createAppContext({ openApiSpecFetcher: fetcher })),
  );
  const origin = getBetterAuthTrustedOrigins()[0] ?? "";
  let owner: ProjectSecretsTestUser;
  let member: ProjectSecretsTestUser;
  let projectId: UuidV7;

  const fetchSpec = (url: string, user = owner) =>
    apiClient.api
      .projects({ projectId })
      ["http-connections"]["openapi-fetch"].post(
        { url },
        { headers: { ...user.authHeaders, origin } },
      );

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("openapi-owner");
    member = await createProjectSecretsTestUser("openapi-member");
    projectId = await createProjectSecretsTestProject(apiClient, owner);
    await addWriteMember(apiClient, projectId, owner, member);
  });

  afterAll(async () => {
    await host.server.stop(true);
  });

  test("a public https spec comes back as text", async () => {
    const result = await unwrapAsync(
      fetchSpec("https://specs.example.com/openapi.json"),
    );

    expect(result).toEqual({
      url: "https://specs.example.com/openapi.json",
      text: SPEC,
    });
  });

  test("plain http is refused before anything is sent", async () => {
    host.paths.length = 0;
    const { error } = await fetchSpec("http://specs.example.com/openapi.json");

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({ code: "OPENAPI_SPEC_URL_INVALID" });
    expect(host.paths).toEqual([]);
  });

  test("a host on a private address is refused", async () => {
    host.paths.length = 0;
    const { error } = await fetchSpec(
      "https://internal.example.com/openapi.json",
    );

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({ code: "OPENAPI_SPEC_URL_INVALID" });
    expect(host.paths).toEqual([]);
  });

  test("a spec past the size cap is refused", async () => {
    const { error } = await fetchSpec("https://specs.example.com/huge.json");

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({ code: "OPENAPI_SPEC_TOO_LARGE" });
  });

  test("redirects and error statuses are 502", async () => {
    const moved = await fetchSpec("https://specs.example.com/moved.json");
    const missing = await fetchSpec("https://specs.example.com/missing.json");

    expect(moved.error?.status).toBe(502);
    expect(moved.error?.value).toMatchObject({
      code: "OPENAPI_SPEC_UNAVAILABLE",
    });
    expect(missing.error?.status).toBe(502);
    expect(JSON.stringify(missing.error?.value)).toContain("HTTP 404");
  });

  test("a member without settings:write is refused", async () => {
    const { error } = await fetchSpec(
      "https://specs.example.com/openapi.json",
      member,
    );

    expect(error?.status).toBe(403);
  });
});
