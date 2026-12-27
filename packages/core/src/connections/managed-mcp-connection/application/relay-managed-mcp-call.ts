import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { isUuidV7, type UuidV7 } from "@scarn/core/common/contracts/uuid-v7";
import { getDb } from "@scarn/core/lib/db";
import { CoreError } from "@scarn/core/lib/errors";
import type { TaskRunClaim } from "@scarn/core/tasks/task-run/application/task-run-repo";
import {
  createManagedOperation,
  type ManagedLaunchConnectionEntity,
  type ManagedOperation,
} from "../domain/managed-launch-connection-entity";
import {
  launchClaimTokenDigest,
  mcpSessionIdDigest,
  relayCapabilityDigest,
} from "../domain/managed-launch-digests";
import type { ManagedAccessToken } from "./acquire-managed-access-token";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import {
  admittedAccessToken,
  refreshedAccessToken,
  type RelayAccessTokenDeps,
} from "./relay-access-token";
import {
  isHttpConnectionServer,
  mcpConnectionServerOf,
  type ManagedMcpConnectionServer,
} from "../domain/managed-connection-server";
import {
  managedKeyCredentialOf,
  managedKeyHeaders,
} from "./managed-key-headers";
import type { ManagedKeySecrets } from "./managed-key-secrets";
import type { ManagedLaunchRepo } from "./managed-launch-repo";
import {
  serveManagedHttpCall,
  type ServeManagedHttpCallDeps,
} from "./serve-managed-http-call";
import {
  bearerAuthHeaders,
  type ManagedMcpPassthrough,
  type ManagedMcpPassthroughResult,
} from "./managed-mcp-passthrough";

/** Request bodies larger than this are refused before admission (decision 14). */
export const MANAGED_RELAY_MAX_BODY_BYTES = 64 * 1024;
/** An operation's lease outlives its call by this much (decision 15). */
export const MANAGED_OPERATION_DEADLINE_GRACE_MS = 5_000;

export type RelayManagedMcpCallDeps = RelayAccessTokenDeps & {
  managedLaunchRepo: Pick<
    ManagedLaunchRepo,
    | "loadAdmission"
    | "insertOperation"
    | "deleteOperation"
    | "saveSessionBinding"
  >;
  managedMcpPassthrough: ManagedMcpPassthrough;
  managedHttpMcpAdapter: ServeManagedHttpCallDeps["managedHttpMcpAdapter"];
  managedKeySecrets: ManagedKeySecrets;
  /** Keeps the host alive for `task`, which settles after the response is sent. */
  runAfterResponse: (task: Promise<unknown>) => void;
};

export type RelayManagedMcpCallInput = {
  /** The `:launchConnectionId` the caller addressed. */
  launchConnectionId: string;
  request: Request;
};

type RelayRequest = {
  method: "POST" | "DELETE";
  launchConnectionId: UuidV7;
  capability: string;
  sessionId: string | null;
  headers: Headers;
  body: Uint8Array<ArrayBuffer> | null;
  signal: AbortSignal;
};

/**
 * A relay refusal or provider failure. Its `meta` is public: it only ever
 * holds the launch's authority-loss reason or a provider status class.
 */
export class ManagedRelayError extends CoreError {
  constructor(
    code: string,
    message: string,
    status: number,
    meta?: Record<string, unknown>,
  ) {
    super({ code, message, status, meta });
  }
}

const relayError = (
  code: string,
  message: string,
  status: number,
  meta?: Record<string, unknown>,
) => new ManagedRelayError(code, message, status, meta);

const unauthorized = () =>
  relayError(
    "MANAGED_RELAY_UNAUTHORIZED",
    "The relay capability is missing or not valid for this URL",
    401,
  );

const tooLarge = () =>
  relayError(
    "MANAGED_RELAY_BODY_TOO_LARGE",
    `The request body exceeds ${String(MANAGED_RELAY_MAX_BODY_BYTES)} bytes`,
    413,
  );

/** The closed list a non-2xx or failed forward maps to; nothing the provider sent is kept. */
const providerFailure = (
  result: Exclude<ManagedMcpPassthroughResult, { kind: "forwarded" }>,
): CoreError => {
  if (result.kind === "failed") {
    return result.failure === "timeout"
      ? relayError(
          "MANAGED_PROVIDER_TIMEOUT",
          "The provider didn't answer in time",
          504,
        )
      : relayError(
          "MANAGED_PROVIDER_UNAVAILABLE",
          "The provider could not be reached",
          502,
        );
  }
  if (result.status === 401) {
    return relayError(
      "MANAGED_PROVIDER_UNAUTHORIZED",
      "The provider refused the connection's credentials",
      502,
    );
  }
  return relayError(
    "MANAGED_PROVIDER_ERROR",
    "The provider answered with an error",
    502,
    { providerStatusClass: `${String(Math.floor(result.status / 100))}xx` },
  );
};

const readCappedBody = async (
  request: Request,
): Promise<Uint8Array<ArrayBuffer> | null> => {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MANAGED_RELAY_MAX_BODY_BYTES) {
    await request.body?.cancel().catch(() => undefined);
    throw tooLarge();
  }
  if (!request.body) {
    return null;
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > MANAGED_RELAY_MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }
  return total === 0 ? null : Buffer.concat(chunks);
};

/** Step 1: everything that is refused without touching the database. */
const readRelayRequest = async ({
  launchConnectionId,
  request,
}: RelayManagedMcpCallInput): Promise<RelayRequest> => {
  if (request.method !== "POST" && request.method !== "DELETE") {
    throw relayError(
      "METHOD_NOT_ALLOWED",
      "The relay accepts only POST and DELETE",
      405,
    );
  }
  if (request.url.includes("?")) {
    throw relayError(
      "MANAGED_RELAY_QUERY_NOT_ALLOWED",
      "The relay URL takes no query string",
      400,
    );
  }
  if (request.headers.has("origin")) {
    throw relayError(
      "MANAGED_RELAY_ORIGIN_NOT_ALLOWED",
      "The relay doesn't accept browser requests",
      400,
    );
  }
  const body = await readCappedBody(request);
  const capability = request.headers
    .get("authorization")
    ?.match(/^Bearer ([\w-]+)$/u)?.[1];
  if (!capability || !isUuidV7(launchConnectionId)) {
    throw unauthorized();
  }
  return {
    method: request.method,
    launchConnectionId,
    capability,
    sessionId: request.headers.get("mcp-session-id"),
    headers: request.headers,
    body,
    signal: request.signal,
  };
};

const sameDigest = (a: Buffer, b: Buffer): boolean =>
  a.length === b.length && timingSafeEqual(a, b);

/** The run is `running` under the claim that registered the launch, with a live lease. */
const holdsLaunchClaim = (
  run: TaskRunClaim | null,
  launch: ManagedLaunchConnectionEntity,
  now: Date,
): boolean =>
  run?.status === "running" &&
  run.claimToken !== null &&
  sameDigest(launchClaimTokenDigest(run.claimToken), launch.claimTokenDigest) &&
  run.leaseExpiresAt instanceof Date &&
  run.leaseExpiresAt.getTime() > now.getTime();

/**
 * Step 2, one short transaction: authenticate the capability, require the
 * run and launch live, take the connection `FOR SHARE` and require the
 * pinned authority, check the session binding, and lease an operation.
 */
const admit = (
  request: RelayRequest,
  deps: RelayManagedMcpCallDeps,
): Promise<{
  launch: ManagedLaunchConnectionEntity;
  /** The connection as admission read it, holding the launch's pinned authority. */
  connection: ManagedConnectionEntity;
  operation: ManagedOperation;
}> =>
  getDb().transaction(async (tx) => {
    const now = deps.timeProvider.now();
    const admission = await deps.managedLaunchRepo.loadAdmission(
      relayCapabilityDigest(request.capability),
      now,
      tx,
    );
    if (admission?.launch.id !== request.launchConnectionId) {
      throw unauthorized();
    }
    const { launch, run, connection } = admission;
    if (launch.state !== "open" || !holdsLaunchClaim(run, launch, now)) {
      throw relayError(
        "MANAGED_LAUNCH_NOT_ACTIVE",
        "The run this launch belongs to is no longer running under its claim",
        409,
      );
    }
    const reason = connection
      ? launch.authorityLossReason(connection)
      : "disconnected";
    if (reason !== null || !connection) {
      throw relayError(
        "MANAGED_CONNECTION_AUTHORITY_LOST",
        "The connection this launch uses was disconnected, replaced or needs reconnecting",
        409,
        { reason },
      );
    }
    if (
      request.sessionId !== null &&
      (launch.mcpSessionIdDigest === null ||
        !sameDigest(
          mcpSessionIdDigest(request.sessionId),
          launch.mcpSessionIdDigest,
        ))
    ) {
      throw relayError(
        "MANAGED_MCP_SESSION_NOT_FOUND",
        "This MCP session doesn't belong to this launch",
        404,
      );
    }
    const operation = createManagedOperation({
      launchConnectionId: launch.id,
      startedAt: now,
      deadlineAt: new Date(
        now.getTime() +
          deps.managedMcpPassthrough.callTimeoutMs +
          MANAGED_OPERATION_DEADLINE_GRACE_MS,
      ),
    });
    if (!(await deps.managedLaunchRepo.insertOperation(operation, tx))) {
      throw relayError(
        "MANAGED_RELAY_TOO_MANY_OPERATIONS",
        "This launch already has as many calls in flight as it may",
        429,
      );
    }
    return { launch, connection, operation };
  });

const initializeRequestSchema = z.union([
  z.object({ method: z.literal("initialize") }),
  z
    .array(z.unknown())
    .refine((messages) =>
      messages.some(
        (message) =>
          z.object({ method: z.literal("initialize") }).safeParse(message)
            .success,
      ),
    ),
]);

const isInitializeRequest = (body: Uint8Array | null): boolean => {
  if (!body) {
    return false;
  }
  try {
    return initializeRequestSchema.safeParse(
      JSON.parse(Buffer.from(body).toString("utf8")),
    ).success;
  } catch {
    return false;
  }
};

/** Steps 3 and 4 for an OAuth connection: token, forward, and one refresh and resend on 401. */
const forwardWithAccessToken = async (
  forward: Forward,
  connection: ManagedConnectionEntity,
  deps: RelayManagedMcpCallDeps,
): Promise<ManagedMcpPassthroughResult> => {
  const send = ({ server, accessToken }: ManagedAccessToken) =>
    forward(mcpConnectionServerOf(server), bearerAuthHeaders(accessToken));
  const token = await admittedAccessToken(connection, deps);
  const result = await send(token);
  if (result.kind === "rejected" && result.status === 401) {
    return await send(await refreshedAccessToken(connection, token, deps));
  }
  return result;
};

type Forward = (
  server: ManagedMcpConnectionServer,
  authHeaders: Readonly<Record<string, string>>,
) => Promise<ManagedMcpPassthroughResult>;

/** Steps 3 to 5: credentials, forward, session binding. */
const forwardAdmitted = async (
  request: RelayRequest,
  launch: ManagedLaunchConnectionEntity,
  connection: ManagedConnectionEntity,
  deps: RelayManagedMcpCallDeps,
): Promise<Extract<ManagedMcpPassthroughResult, { kind: "forwarded" }>> => {
  const forward: Forward = (server, authHeaders) =>
    deps.managedMcpPassthrough.forward({
      server,
      method: request.method,
      headers: request.headers,
      body: request.body,
      authHeaders,
      signal: request.signal,
    });

  const credential = managedKeyCredentialOf(connection);
  const { server } = connection;
  let result: ManagedMcpPassthroughResult;
  if (isHttpConnectionServer(server)) {
    result = await serveManagedHttpCall(request, connection, server, deps);
  } else if (credential === null) {
    result = await forwardWithAccessToken(forward, connection, deps);
  } else {
    result = await forward(
      server,
      await managedKeyHeaders(credential, deps.managedKeySecrets),
    );
  }
  if (result.kind !== "forwarded") {
    throw providerFailure(result);
  }

  const providerSessionId = result.headers.get("mcp-session-id");
  if (providerSessionId !== null && isInitializeRequest(request.body)) {
    try {
      await deps.managedLaunchRepo.saveSessionBinding(
        launch.bindSession(mcpSessionIdDigest(providerSessionId)),
      );
    } catch (error) {
      await result.body?.cancel().catch(() => undefined);
      throw error;
    }
  }
  return result;
};

/**
 * `POST|DELETE /mcp-relay/:launchConnectionId`: relays one MCP request from
 * a run's agent to the connection's MCP resource with the server-held
 * access token (decisions 11, 14 and 15). A serving grant issued for another
 * resource than the connection's is refused before anything is sent. A
 * request refused by its shape never reaches the database; nothing reaches
 * the provider unless the
 * capability, the run's claim and lease, the launch and the connection's
 * pinned authority all hold and an operation was leased for the call.
 *
 * The capability is matched by its SHA-256 digest through a unique index,
 * which reveals nothing about the capability; the row it names must also be
 * the one in the URL. Either mismatch is the same 401, so a caller learns
 * nothing about which launch IDs exist. A run that isn't running under the
 * launch's claim with a live lease, or a closed launch, is 409
 * `MANAGED_LAUNCH_NOT_ACTIVE`; a connection that moved is 409
 * `MANAGED_CONNECTION_AUTHORITY_LOST` with the launch's loss reason.
 *
 * The access token comes from `managedAccessTokenCache` when it holds one
 * acquired under the generation, serving grant and server admission just
 * read; otherwise it is acquired through the database and cached. A 401
 * drops the cached token before the forced refresh.
 *
 * A key connection (ADR 0035) has no token: its method's headers are
 * filled from the project secrets its fields point at, read on the server
 * for each call and never cached, logged or returned, and a 401 is not
 * retried.
 *
 * An HTTP connection (ADR 0040) is answered by `managedHttpMcpAdapter`
 * instead, with its key's headers or its OAuth access token; the API's
 * failures come back inside a 200 MCP answer. A 401 to a key records a
 * `key_rejected` event; a 401 to an access token gets one forced refresh
 * and resend, then moves the connection to `reconnect_required`
 * (`token_rejected`).
 *
 * A 2xx body is streamed back unchanged (decision 8). Any other answer
 * becomes a fixed error with no provider body or header; a 401 first gets
 * one forced refresh and one resend of the buffered body. An open stream
 * isn't re-checked against authority: new calls are refused at admission
 * and the seal fence fails the run. The operation is deleted once the
 * stream ends, fails or is cancelled, through `runAfterResponse`; the
 * caller's abort (`request.signal`) ends the upstream request too.
 */
export const relayManagedMcpCall = async (
  input: RelayManagedMcpCallInput,
  deps: RelayManagedMcpCallDeps,
): Promise<Response> => {
  const request = await readRelayRequest(input);
  const { launch, connection, operation } = await admit(request, deps);
  const releaseOperation = () =>
    deps.managedLaunchRepo.deleteOperation(operation.id);

  let result: Awaited<ReturnType<typeof forwardAdmitted>>;
  try {
    result = await forwardAdmitted(request, launch, connection, deps);
  } catch (error) {
    await releaseOperation();
    throw error;
  }
  deps.runAfterResponse(result.closed.then(releaseOperation));
  return new Response(result.body, {
    status: result.status,
    headers: result.headers,
  });
};
