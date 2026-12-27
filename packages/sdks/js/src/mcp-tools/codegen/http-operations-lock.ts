/**
 * The lock of an HTTP connector, built from its operations rather than a
 * live `tools/list` (plan decision 16): each operation becomes the tool the
 * relay lists for it, so the hash changes whenever an operation's name,
 * description or input schema does. Annotations aren't recorded; the lock
 * format has no field for them.
 */
import {
  httpOperationTool,
  type HttpOperation,
} from "../../connectors/http-operations";
import { buildMcpToolLock, type McpToolLock } from "./lock";

export function buildHttpOperationsLock(options: {
  readonly server: string;
  readonly listedAt: string | Date;
  readonly operations: readonly HttpOperation[];
}): McpToolLock {
  return buildMcpToolLock({
    server: options.server,
    listedAt: options.listedAt,
    tools: options.operations.map((operation) => {
      const tool = httpOperationTool(operation);
      return {
        name: tool.name,
        description: tool.description,
        inputSchema: tool.inputSchema,
      };
    }),
  });
}
