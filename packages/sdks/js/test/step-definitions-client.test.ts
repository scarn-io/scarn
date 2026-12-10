import { describe, expect, test } from "bun:test";
import { createStepDefinitionsClient } from "../src/definitions/steps/step-definitions-client";
import {
  defineStep,
  type StepDefinitionSpec,
} from "../src/definitions/steps/define-step";
import { Features } from "../src/definitions/steps/step-features";
import { notion } from "./mcp-tool-step-fixtures";

type CapturedRequest = {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
};

type MockResponse = { status: number; body: unknown };

async function readRequestDetails(
  input: string | URL | Request,
  init?: RequestInit,
): Promise<{
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}> {
  if (input instanceof Request) {
    const text = await input.clone().text();
    return {
      url: input.url,
      method: input.method,
      headers: Object.fromEntries(input.headers.entries()),
      body: text.length > 0 ? JSON.parse(text) : undefined,
    };
  }
  const url = input instanceof URL ? input.toString() : input;
  const rawHeaders = init?.headers;
  const headers =
    rawHeaders instanceof Headers
      ? Object.fromEntries(rawHeaders.entries())
      : Object.fromEntries(
          Object.entries(
            (rawHeaders as Record<string, string> | undefined) ?? {},
          ),
        );
  const rawBody = init?.body;
  const body =
    typeof rawBody === "string" && rawBody.length > 0
      ? (JSON.parse(rawBody) as unknown)
      : undefined;
  return { url, method: init?.method ?? "GET", headers, body };
}

function createMockFetch(responses: MockResponse[]): {
  mockFetch: typeof globalThis.fetch;
  captured: CapturedRequest[];
} {
  let callIndex = 0;
  const captured: CapturedRequest[] = [];

  const mockFetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    captured.push(await readRequestDetails(input, init));

    const resp = responses[callIndex++] ?? { status: 200, body: null };
    if (resp.body !== null && resp.body !== undefined) {
      return new Response(JSON.stringify(resp.body), {
        status: resp.status,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("", { status: resp.status });
  };

  return { mockFetch: mockFetch as typeof globalThis.fetch, captured };
}

const AUTH_HEADER = { Authorization: "Bearer test-token" };
const BASE_URL = "https://scarn.example.com";

function makeSpec(overrides?: Partial<StepDefinitionSpec>): StepDefinitionSpec {
  return {
    key: "investigate",
    name: "Investigate",
    description: null,
    version: 1,
    kind: "user_defined",
    status: "active",
    environment: null,
    prompt: "Investigate the issue.",
    inputSchemaJson: null,
    resultSchemaJson: null,
    opencodeMcpJson: null,
    healthChecksJson: null,
    ...overrides,
  };
}

describe("createStepDefinitionsClient.upsertFromSpec", () => {
  test("sends PUT to /api/step-definitions with the spec, projectId and schemas", async () => {
    const { mockFetch, captured } = createMockFetch([
      { status: 200, body: { id: "step-id" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      const spec = makeSpec();
      await client.upsertFromSpec("proj-1", spec, { headers: AUTH_HEADER });

      expect(captured).toHaveLength(1);
      expect(captured[0]?.method).toBe("PUT");
      expect(captured[0]?.url).toBe(`${BASE_URL}/api/step-definitions`);
      expect(captured[0]?.body).toEqual({
        ...spec,
        inputSchemaJson: { type: "object" },
        resultSchemaJson: null,
        entrypointJson: null,
        errors: [],
        retry: [],
        maxTurns: null,
        concurrency: null,
        concurrencyGroups: [],
        grants: [],
        grantRequests: false,
        projectId: "proj-1",
      });
      // Headers.entries() lowercases header names per the WHATWG spec.
      expect(captured[0]?.headers["authorization"]).toBe("Bearer test-token");
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("pushes a defineStep with no result as a conversation step, with a null result schema", async () => {
    const { mockFetch, captured } = createMockFetch([
      { status: 200, body: { id: "step-id" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      const grill = defineStep({
        key: "grill",
        name: "Grill",
        agentPrompt: "Grill the person.",
      });
      await client.upsertFromSpec("proj-1", grill, {
        headers: AUTH_HEADER,
      });
      expect(captured[0]?.body).toMatchObject({
        key: "grill",
        resultSchemaJson: null,
      });
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("pushes a code step with no result schema with an object schema", async () => {
    const { mockFetch, captured } = createMockFetch([
      { status: 200, body: { id: "step-id" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      await client.upsertFromSpec(
        "proj-1",
        makeSpec({ kind: "code", prompt: null, resultSchemaJson: null }),
        { headers: AUTH_HEADER },
      );
      expect(captured[0]?.body).toMatchObject({
        resultSchemaJson: { type: "object" },
      });
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("sends an inline managed runtime in the request body", async () => {
    const { mockFetch, captured } = createMockFetch([
      { status: 200, body: { id: "step-id" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      await client.upsertFromSpec(
        "proj-1",
        makeSpec({
          kind: "code",
          prompt: null,
          environment: {
            kind: "inline",
            runtime: { kind: "managed", id: "bun1" },
            envJson: null,
          },
        }),
        { headers: AUTH_HEADER },
      );
      expect(captured[0]?.body).toMatchObject({
        environment: {
          kind: "inline",
          runtime: { kind: "managed", id: "bun1" },
          envJson: null,
        },
      });
      expect(captured[0]?.body).not.toHaveProperty("managedRuntime");
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("sends maxTurns, concurrency and grants in the request body", async () => {
    const { mockFetch, captured } = createMockFetch([
      { status: 200, body: { id: "step-id" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      const wayfinder = defineStep({
        key: "wayfinder",
        name: "Wayfinder",
        agentPrompt: "Find the way.",
        turns: { until: "finished", max: 40 },
        concurrency: { max: 1, waiting: 1 },
        features: [
          Features.workItems.read({ scope: "children" }),
          Features.workItems.create({ scope: "children", labels: ["afk"] }),
          Features.grantRequests(),
        ],
      });
      await client.upsertFromSpec("proj-1", wayfinder, {
        headers: AUTH_HEADER,
      });
      expect(captured[0]?.body).toMatchObject({
        grantRequests: true,
        maxTurns: 40,
        concurrency: { max: 1, waiting: 1 },
        grants: [
          { resource: "workItem", action: "read", scope: "children" },
          {
            resource: "workItem",
            action: "create",
            scope: "children",
            labels: ["afk"],
          },
        ],
      });
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("returns the parsed response body", async () => {
    const { mockFetch } = createMockFetch([
      { status: 200, body: { id: "step-id", key: "investigate" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      const result = await client.upsertFromSpec("proj-1", makeSpec(), {
        headers: AUTH_HEADER,
      });
      expect(result).toMatchObject({ id: "step-id", key: "investigate" });
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("keeps a null prompt as null in the request body (code steps carry no prompt; the API rejects empty strings)", async () => {
    const { mockFetch, captured } = createMockFetch([
      { status: 200, body: { id: "step-id" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      await client.upsertFromSpec("proj-1", makeSpec({ prompt: null }), {
        headers: AUTH_HEADER,
      });

      expect(captured[0]?.body).toMatchObject({
        projectId: "proj-1",
        prompt: null,
      });
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("serializes envJson inside the environment reference", async () => {
    const { mockFetch, captured } = createMockFetch([
      { status: 200, body: { id: "step-id" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      const envJson = [
        {
          name: "WAREHOUSE_TOKEN",
          source: "inherit",
          from: "WAREHOUSE_TOKEN",
          secret: true,
          optional: false,
        },
      ] as const;
      await client.upsertFromSpec(
        "proj-1",
        makeSpec({ environment: { kind: "inline", envJson: [...envJson] } }),
        { headers: AUTH_HEADER },
      );

      expect(captured[0]?.body).toMatchObject({
        environment: { kind: "inline", envJson },
      });
      expect(captured[0]?.body).not.toHaveProperty("envJson");
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("sends a defineStep handle's declared errors, without its signals or call signature", async () => {
    const { mockFetch, captured } = createMockFetch([
      { status: 200, body: { id: "step-id" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      const step = defineStep({
        key: "plan",
        name: "Plan",
        agentPrompt: "Plan the change.",
        errors: ["NoPlan", "TooBig"],
      });
      await client.upsertFromSpec("proj-1", step, { headers: AUTH_HEADER });

      expect(captured[0]?.body).toMatchObject({
        key: "plan",
        name: "Plan",
        prompt: "Plan the change.",
        errors: ["NoPlan", "TooBig"],
      });
      expect(captured[0]?.body).not.toHaveProperty(
        "signalExtractorDefinitions",
      );
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("sends an mcp_tool step's kind and toolCallJson", async () => {
    const { mockFetch, captured } = createMockFetch([
      { status: 200, body: { id: "step-id" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      const step = notion.tools.search.step();
      await client.upsertFromSpec("proj-1", step, { headers: AUTH_HEADER });

      expect(captured[0]?.body).toMatchObject({
        kind: "mcp_tool",
        prompt: null,
        toolCallJson: step.toolCall,
        resultSchemaJson: step.resultSchemaJson,
      });
    } finally {
      globalThis.fetch = prev;
    }
  });

  test("throws when the server returns an error status", async () => {
    const { mockFetch } = createMockFetch([
      { status: 422, body: { title: "Invalid spec" } },
    ]);
    const prev = globalThis.fetch;
    globalThis.fetch = mockFetch;

    let caughtError: unknown;
    try {
      const client = createStepDefinitionsClient(BASE_URL);
      await client.upsertFromSpec("proj-1", makeSpec(), {
        headers: AUTH_HEADER,
      });
    } catch (err) {
      caughtError = err;
    } finally {
      globalThis.fetch = prev;
    }
    expect(caughtError).toBeInstanceOf(Error);
  });
});
