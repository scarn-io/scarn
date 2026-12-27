import type { UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import type { AnyJsonObject } from "@scarn/core/common/contracts/json";
import type { UserAuthorizationService } from "@scarn/core/access/authorization/application/user-authorization-service";
import {
  CoreError,
  CoreValidationError,
  ResourceNotFoundError,
} from "@scarn/core/lib/errors";
import {
  callHttpConnectionToolSchema,
  type CallHttpConnectionToolInput,
  type HttpConnectionToolResultContract,
} from "../contracts/http-connection-contracts";
import { isHttpConnectionServer } from "../domain/managed-connection-server";
import { managedConnectionNotReady } from "./acquire-managed-access-token";
import { requireConnectionToolLister } from "./managed-connection-access";
import type { ManagedConnectionRepo } from "./managed-connection-repo";
import {
  serveManagedHttpCall,
  type ServeManagedHttpCallDeps,
} from "./serve-managed-http-call";

export type CallHttpConnectionToolDeps = ServeManagedHttpCallDeps & {
  userAuthz: UserAuthorizationService;
  managedConnectionRepo: Pick<ManagedConnectionRepo, "loadByName">;
};

const CALL_ID = 1;

export const httpConnectionNotHttp = (name: string) =>
  new CoreError({
    code: "MANAGED_CONNECTION_NOT_HTTP",
    message: `The connection "${name}" is an MCP connection, not an HTTP one.`,
    status: 409,
  });

const toolCallRefused = (message: string) =>
  new CoreValidationError(message, "MANAGED_HTTP_TOOL_CALL_INVALID");

type JsonRpcAnswer = {
  result?: { isError?: unknown; content?: unknown };
  error?: { message?: unknown };
};

const toolResultOf = (
  answer: JsonRpcAnswer,
): HttpConnectionToolResultContract => {
  if (answer.error !== undefined) {
    throw toolCallRefused(
      typeof answer.error.message === "string"
        ? answer.error.message
        : "The tool call was refused",
    );
  }
  const content = answer.result?.content;
  return {
    isError: answer.result?.isError === true,
    content: Array.isArray(content) ? (content as AnyJsonObject[]) : [],
  };
};

/**
 * Calls one tool of the project's HTTP connection `name` outside any run
 * (ADR 0040), so people can check an operation before a run relies on it.
 * The call goes through the relay's own adapter as a `tools/call` request:
 * the same read-only check, untrusted-data labelling, key redaction and
 * error mapping a run gets, and a 401 from the API records `key_rejected`.
 * API failures come back as an `isError` result; a call the adapter refuses
 * (unknown tool, invalid arguments) is 422 `MANAGED_HTTP_TOOL_CALL_INVALID`.
 * Needs `executions:write`, as listing a connection's tools does: anyone who
 * can start a run can make the same call through it.
 */
export const callHttpConnectionTool = async (
  input: {
    projectId: UuidV7;
    name: string;
    body: CallHttpConnectionToolInput;
    signal?: AbortSignal;
  },
  deps: CallHttpConnectionToolDeps,
): Promise<HttpConnectionToolResultContract> => {
  await requireConnectionToolLister(deps.userAuthz, input.projectId);
  const body = callHttpConnectionToolSchema.parse(input.body);
  const connection = await deps.managedConnectionRepo.loadByName(
    input.projectId,
    input.name,
  );
  if (!connection) {
    throw new ResourceNotFoundError("Managed connection", input.name);
  }
  const { server } = connection;
  if (!isHttpConnectionServer(server)) {
    throw httpConnectionNotHttp(input.name);
  }
  if (
    connection.state !== "ready" &&
    connection.state !== "ready_with_pending_reconnect"
  ) {
    throw managedConnectionNotReady(
      connection.state,
      "reasonCode" in connection ? connection.reasonCode : null,
    );
  }

  const request = {
    jsonrpc: "2.0",
    id: CALL_ID,
    method: "tools/call",
    params: { name: body.tool, arguments: body.input },
  };
  const served = await serveManagedHttpCall(
    {
      method: "POST",
      headers: new Headers({
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      }),
      body: new TextEncoder().encode(JSON.stringify(request)),
      signal: input.signal ?? new AbortController().signal,
    },
    connection,
    server,
    deps,
  );
  const text =
    served.body === null ? "" : await new Response(served.body).text();
  return toolResultOf(JSON.parse(text) as JsonRpcAnswer);
};
