/**
 * `POST /projects/:projectId/http-connections/:name/call` (ADR 0040): one
 * tool call of an HTTP connection outside any run, through the relay's own
 * adapter, against a fake REST API on loopback.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { UuidV7 } from "@/common/contracts/uuid-v7";
import { GuardedHttpMcpAdapter } from "@/connections/managed-mcp-connection/infra/guarded-http-mcp-adapter";
import {
  keyRejectedMessage,
  UNTRUSTED_DATA_LINE,
} from "@/connections/managed-mcp-connection/infra/http-mcp-adapter";
import { REDACTED } from "@/connections/managed-mcp-connection/infra/http-mcp-redaction";
import { getDb } from "@/lib/db";
import { managedConnectionEvents } from "@/lib/db/schema";
import {
  addProjectMember,
  createProjectSecretsTestProject,
  createProjectSecretsTestUser,
  type ProjectSecretsTestUser,
} from "tests/secrets/secret/integration/project-secret-test-support";
import { unwrapAsync } from "tests/utils";
import { createManagedConnectionHarness } from "./managed-connection-test-support";

const startFakeApi = () => {
  const paths: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (request): Response => {
      const url = new URL(request.url);
      paths.push(`${request.method} ${url.pathname}`);
      const key = request.headers.get("x-api-key") ?? "";
      if (url.pathname === "/v1/invoices") {
        return Response.json({ data: [{ id: "in_1" }], echoedKey: key });
      }
      if (url.pathname.endsWith("/refunds")) {
        return Response.json(
          { error: { message: "amount must be positive" } },
          { status: 422 },
        );
      }
      if (url.pathname === "/v1/invoices/revoked") {
        return Response.json({ error: "revoked" }, { status: 401 });
      }
      return Response.json({ id: url.pathname });
    },
  });
  return { server, paths, origin: `http://127.0.0.1:${String(server.port)}` };
};

const operations = [
  {
    name: "list_invoices",
    description: "List invoices, newest first.",
    method: "GET" as const,
    path: "/invoices",
  },
  {
    name: "get_invoice",
    description: "Get one invoice by its id.",
    method: "GET" as const,
    path: "/invoices/{invoiceId}",
    params: { path: { invoiceId: { type: "string" } } },
  },
  {
    name: "refund_invoice",
    description: "Refund part or all of a paid invoice.",
    method: "POST" as const,
    path: "/invoices/{invoiceId}/refunds",
    params: { path: { invoiceId: { type: "string" } } },
  },
];

describe("calling an HTTP connection's tool outside a run", () => {
  const api = startFakeApi();
  const harness = createManagedConnectionHarness({
    loopbackOrigins: [api.origin],
    httpAdapter: (guards) => new GuardedHttpMcpAdapter({ guards }),
  });
  const { apiClient, appContext, origin } = harness;
  const apiKey = `acme-key-${crypto.randomUUID()}`;
  let owner: ProjectSecretsTestUser;
  let projectId: UuidV7;

  const http = (name: string) =>
    apiClient.api.projects({ projectId })["http-connections"]({ name });
  const headersOf = (user: ProjectSecretsTestUser) => ({
    ...user.authHeaders,
    origin,
  });
  const call = (
    name: string,
    tool: string,
    input: Record<string, unknown> = {},
    user = owner,
  ) => http(name).call.post({ tool, input }, { headers: headersOf(user) });
  const textOf = (content: Record<string, unknown>[]) =>
    content
      .map((block) => (typeof block["text"] === "string" ? block["text"] : ""))
      .join("\n");

  beforeAll(async () => {
    owner = await createProjectSecretsTestUser("http-call-owner");
    projectId = await createProjectSecretsTestProject(apiClient, owner);
    await unwrapAsync(
      apiClient.api
        .projects({ projectId })
        .secrets.post(
          { name: "ACME_API_KEY", value: apiKey },
          { headers: owner.authHeaders },
        ),
    );
    const body = {
      label: "Acme",
      baseUrl: `${api.origin}/v1`,
      operations,
      headers: { "X-Api-Key": "{token}" },
      fields: { token: { project: "ACME_API_KEY" } },
    };
    await unwrapAsync(
      http("acme").put(
        { ...body, readOnly: false },
        { headers: headersOf(owner) },
      ),
    );
    await unwrapAsync(http("acme-ro").put(body, { headers: headersOf(owner) }));
  });

  afterAll(async () => {
    await api.server.stop(true);
    await harness.fake.stop();
  });

  test("a call returns the labelled data with the key redacted", async () => {
    const result = await unwrapAsync(call("acme", "list_invoices"));

    expect(result.isError).toBe(false);
    const text = textOf(result.content);
    expect(text.startsWith(UNTRUSTED_DATA_LINE("Acme"))).toBe(true);
    expect(text).toContain("in_1");
    expect(text).toContain(REDACTED);
    expect(text).not.toContain(apiKey);
  });

  test("the CLI twin takes no Origin", async () => {
    const result = await unwrapAsync(
      http("acme").call.cli.post(
        { tool: "get_invoice", input: { invoiceId: "in_1" } },
        { headers: owner.authHeaders },
      ),
    );

    expect(result.isError).toBe(false);
    expect(textOf(result.content)).toContain("/v1/invoices/in_1");
  });

  test("an API 422 is an isError result with its message", async () => {
    const result = await unwrapAsync(
      call("acme", "refund_invoice", { invoiceId: "in_1" }),
    );

    expect(result.isError).toBe(true);
    expect(textOf(result.content)).toContain("amount must be positive");
  });

  test("a write tool on a read-only connection is refused", async () => {
    api.paths.length = 0;
    const { error } = await call("acme-ro", "refund_invoice", {
      invoiceId: "in_1",
    });

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({
      code: "MANAGED_HTTP_TOOL_CALL_INVALID",
    });
    expect(JSON.stringify(error?.value)).toContain(
      "this connection is read-only",
    );
    expect(api.paths).toEqual([]);
  });

  test("a 401 records key_rejected", async () => {
    const result = await unwrapAsync(
      call("acme", "get_invoice", { invoiceId: "revoked" }),
    );

    expect(result.isError).toBe(true);
    expect(textOf(result.content)).toContain(keyRejectedMessage("Acme"));
    const connection = await appContext.managedConnectionRepo.loadByName(
      projectId,
      "acme",
    );
    const events = await getDb()
      .select()
      .from(managedConnectionEvents)
      .where(eq(managedConnectionEvents.connectionId, connection?.id ?? ""));
    expect(events.map((event) => event.type)).toContain("key_rejected");
  });

  test("an unknown tool is a 422", async () => {
    const { error } = await call("acme", "no_such_tool");

    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({
      code: "MANAGED_HTTP_TOOL_CALL_INVALID",
    });
  });

  test("a member without executions:write is refused", async () => {
    const reader = await createProjectSecretsTestUser("http-call-reader");
    await addProjectMember(apiClient, projectId, owner, reader, "read");

    const { error } = await call("acme", "list_invoices", {}, reader);

    expect(error?.status).toBe(403);
  });

  test("a missing connection is a 404 and an MCP one a 409", async () => {
    const missing = await call("nope", "list_invoices");
    expect(missing.error?.status).toBe(404);

    await harness.seedFakeConnection(projectId);
    const mcp = await call("notion", "list_invoices");
    expect(mcp.error?.status).toBe(409);
    expect(mcp.error?.value).toMatchObject({
      code: "MANAGED_CONNECTION_NOT_HTTP",
    });
  });
});
