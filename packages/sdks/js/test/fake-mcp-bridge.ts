/**
 * A local MCP bridge, for tests that run a step's own `entrypoint.fn`: that
 * function builds its connector clients itself, so fakes can't be passed in.
 */
import {
  MCP_BRIDGE_TOKEN_ENV,
  MCP_BRIDGE_URL_ENV,
  mcpBridgeCallRequestSchema,
  type McpBridgeCallRequest,
  type McpBridgeCallResponse,
} from "../src/contracts/mcp-bridge";

export type FakeMcpBridge = {
  readonly calls: McpBridgeCallRequest[];
  /** Stops the server and restores the environment. */
  readonly stop: () => Promise<void>;
};

/** Answers every tool call with `text` and points this process's clients at it. */
export function startFakeMcpBridge(text: string): FakeMcpBridge {
  const calls: McpBridgeCallRequest[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      calls.push(mcpBridgeCallRequestSchema.parse(await request.json()));
      return Response.json({
        status: "ok",
        content: [{ type: "text", text }],
        structuredContent: null,
      } satisfies McpBridgeCallResponse);
    },
  });
  const previous = {
    [MCP_BRIDGE_URL_ENV]: process.env[MCP_BRIDGE_URL_ENV],
    [MCP_BRIDGE_TOKEN_ENV]: process.env[MCP_BRIDGE_TOKEN_ENV],
  };
  process.env[MCP_BRIDGE_URL_ENV] = `http://127.0.0.1:${String(server.port)}`;
  process.env[MCP_BRIDGE_TOKEN_ENV] = "test-token";
  return {
    calls,
    stop: async () => {
      for (const [name, value] of Object.entries(previous)) {
        if (value === undefined) Reflect.deleteProperty(process.env, name);
        else process.env[name] = value;
      }
      await server.stop(true);
    },
  };
}
