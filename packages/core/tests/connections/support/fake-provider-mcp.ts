/**
 * A minimal Streamable HTTP MCP server that stands in for a provider on its
 * real hostname (such as `mcp.us5.datadoghq.com`) without a listener: it is
 * handed to the connection guards as their transport, so the guards' origin
 * allow list and public-address check still run against the real URL.
 * `resolveHost` answers one public address for every host, and `fetchImpl`
 * records each request's URL and headers before answering it.
 *
 * It answers `initialize` with a session id, notifications with 202,
 * `tools/list` with one tool, `tools/call` with `called <name>`, and a
 * `DELETE` with 200. It never echoes a header back.
 */

export type FakeProviderMcpCall = {
  url: string;
  method: string;
  rpcMethod: string | null;
  headers: Headers;
};

const PUBLIC_ADDRESS = "93.184.215.14";

export const FAKE_PROVIDER_TOOL = "search_datadog_logs";

export class FakeProviderMcp {
  readonly calls: FakeProviderMcpCall[] = [];

  readonly resolveHost = (): Promise<readonly string[]> =>
    Promise.resolve([PUBLIC_ADDRESS]);

  readonly fetchImpl = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> =>
    await this.handle(new Request(input, init))) as typeof fetch;

  reset(): void {
    this.calls.length = 0;
  }

  /** Requests with the given JSON-RPC method (or HTTP method for non-POSTs). */
  callsTo(method: string): FakeProviderMcpCall[] {
    return this.calls.filter(
      (call) => (call.rpcMethod ?? call.method) === method,
    );
  }

  private async handle(request: Request): Promise<Response> {
    let message: { id?: unknown; method?: unknown; params?: unknown } = {};
    if (request.method === "POST") {
      message = (await request.json().catch(() => ({}))) as typeof message;
    }
    this.calls.push({
      url: request.url,
      method: request.method,
      rpcMethod: typeof message.method === "string" ? message.method : null,
      headers: new Headers(request.headers),
    });
    if (request.method === "DELETE") {
      return new Response(null, { status: 200 });
    }
    if (request.method !== "POST" || typeof message.method !== "string") {
      return new Response(null, { status: 405 });
    }
    if (message.id === undefined) {
      return new Response(null, { status: 202 });
    }
    const params = (message.params ?? {}) as Record<string, unknown>;
    const reply = (result: object, headers: Record<string, string> = {}) =>
      Response.json(
        { jsonrpc: "2.0", id: message.id, result },
        { headers: { "content-type": "application/json", ...headers } },
      );
    if (message.method === "initialize") {
      return reply(
        {
          protocolVersion: params["protocolVersion"],
          capabilities: { tools: {} },
          serverInfo: { name: "fake-provider-mcp", version: "0" },
        },
        { "mcp-session-id": `fake-provider-${crypto.randomUUID()}` },
      );
    }
    if (message.method === "tools/list") {
      return reply({
        tools: [
          {
            name: FAKE_PROVIDER_TOOL,
            description: "Searches logs",
            inputSchema: {
              type: "object",
              properties: { query: { type: "string" } },
            },
          },
        ],
      });
    }
    if (message.method === "tools/call") {
      const name = typeof params["name"] === "string" ? params["name"] : "";
      return reply({ content: [{ type: "text", text: `called ${name}` }] });
    }
    return Response.json({
      jsonrpc: "2.0",
      id: message.id,
      error: { code: -32601, message: "Method not found" },
    });
  }
}
