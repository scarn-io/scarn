import type {
  OpenCodeMcpServers,
  ResolvedOpenCodeMcpServers,
} from "../../../common/contracts/opencode-mcp";
import {
  machineKeyNeedsConnectionChoices,
  resolveMachineKey,
} from "@scarn/sdk/connectors";
import {
  containsBasicPlaceholder,
  type McpMachineKey,
} from "@scarn/sdk/opencode-mcp";
import { ConfigurationError } from "../../../lib/errors";
import { discoverRepoAgentTools } from "../../../project/agent-tools/infra/discover-repo-agent-tools";
import type {
  McpEnvRef,
  ResolvedStepEnv,
} from "../application/resolve-step-env";
import { logWork, logWorkWarn } from "../application/work-logger";
import {
  availableMachineKey,
  describeMachineKeyFix,
  connectionMachineKeys,
} from "../application/connection-machine-keys";
import { ManagedConnectionNotReadyError } from "../application/managed-connection-not-ready-error";
import type {
  ManagedLaunchResult,
  RegisterLaunchServers,
} from "../contracts/managed-launch-types";
import {
  type ResolvedConnectionAuth,
  resolveStepMcpServers,
} from "./mcp-server-ref-resolver";

/** A step's MCP servers with every ref resolved, plus what env resolution needs from each ref. */
export type StepMcpServerPlan = {
  servers: ResolvedOpenCodeMcpServers | null;
  refs: McpEnvRef[];
  /** The managed relay capabilities in {@link servers}, for the log masker. */
  secretValues: string[];
};

/**
 * Builds a launch's MCP servers from the step's entries and the servers
 * discovered in `workspacePath` (the host-side checkout): refs resolved,
 * every other discovered server disabled. Returns each ref's `requiredEnv`
 * for env resolution (D3). Logs each resolved
 * ref by key, source and type, plus the disabled and skipped server names —
 * never a definition, which can carry secrets.
 *
 * An enabled entry with `auth: { connection }` (logged by key, connection,
 * source and the names of the dropped headers) calls `registerManagedLaunch`
 * once with every such entry's resolved URL and every other enabled remote's,
 * which the server checks against the project's connections, and points at
 * the relay entry it returns (see `pointAtManagedRelay`).
 *
 * A machine key (ADR 0041 decision 13, plan decision 18): an entry whose
 * host `.scarn/.env` (`hostEnv`) sets every field variable of one of its
 * connector's machine keys (the entry's compiled `machineKeys`, or, for a
 * row pushed before them, the catalog connector's of the same id), pointed
 * at one of that key's URLs, calls the server directly with that key's
 * headers instead of the relay (see `applyMachineOverrides`). It is named
 * in the registration's `machineOverrides`, so it needs no project
 * connection. The log names the variables it read, never values. A relayed
 * entry whose connection isn't ready fails with both fixes named.
 *
 * Throws `McpServerRefNotFoundError`, `McpConnectionAuthNotRemoteError`,
 * whatever `registerManagedLaunch` throws (`ManagedConnectionNotReadyError`,
 * `McpConnectionAuthRejectedError`); the caller lets each propagate so the launch fails before OpenCode starts.
 */
export async function planStepMcpServers(input: {
  servers: OpenCodeMcpServers | null | undefined;
  workspacePath: string;
  sessionId: string;
  registerManagedLaunch?: RegisterLaunchServers | undefined;
  /** The host's `.scarn/.env`; only these values make a machine override. */
  hostEnv?: Readonly<Record<string, string>> | undefined;
}): Promise<StepMcpServerPlan> {
  const tools = await discoverRepoAgentTools(input.workspacePath);
  const {
    servers,
    resolvedRefs,
    disabledServers,
    connectionAuth,
    remotesWithoutAuth,
  } = resolveStepMcpServers({
    servers: input.servers,
    tools,
  });
  for (const ref of resolvedRefs) {
    logWork("runtime", "Resolved MCP server ref", {
      sessionId: input.sessionId,
      key: ref.key,
      lookupName: ref.lookupName,
      source: ref.source,
      type: ref.type,
      inlineSecretsRemoved: ref.inlineSecrets.map(
        ({ field, key }) => `${field}.${key}`,
      ),
    });
  }
  if (disabledServers.length > 0 || tools.skipped.length > 0) {
    logWork("runtime", "Repository MCP servers not used by this step", {
      sessionId: input.sessionId,
      disabled: disabledServers,
      skipped: tools.skipped
        .filter((entry) => entry.kind === "server")
        .map(({ source, name, reason }) => ({ source, name, reason })),
    });
  }
  for (const auth of connectionAuth) {
    logWork("runtime", "MCP server uses a managed connection", {
      sessionId: input.sessionId,
      key: auth.key,
      connection: auth.connection,
      source: auth.source,
      droppedHeaders: auth.droppedHeaders,
      droppedOAuth: auth.droppedOAuth,
    });
  }
  const secretValues =
    connectionAuth.length > 0 && servers
      ? await pointAtManagedRelay({
          servers,
          connectionAuth,
          remotesWithoutAuth,
          registerManagedLaunch: input.registerManagedLaunch,
          sessionId: input.sessionId,
          hostEnv: input.hostEnv ?? {},
        })
      : [];
  return {
    servers,
    refs: resolvedRefs.map(({ key, requiredEnv }) => ({ key, requiredEnv })),
    secretValues,
  };
}

const urlsByKey = (entries: readonly { key: string; url: string }[]) =>
  Object.fromEntries(entries.map(({ key, url }) => [key, { url }]));

type MachineOverrideCandidate = {
  auth: ResolvedConnectionAuth;
  key: McpMachineKey;
};

/**
 * The connection-auth entries this host can serve with its own key: those
 * with a machine key (compiled onto the entry, or a catalog connector's for
 * a row pushed before) whose URL reaches the entry's and whose every field
 * variable is set in `hostEnv`.
 */
function machineOverrideCandidates(
  connectionAuth: readonly ResolvedConnectionAuth[],
  hostEnv: Readonly<Record<string, string>>,
): MachineOverrideCandidate[] {
  return connectionAuth.flatMap((auth) => {
    const key = availableMachineKey(auth, hostEnv);
    return key === undefined ? [] : [{ auth, key }];
  });
}

/** Whether an override leaves an option to the project connection's choice. */
const needsConnectionChoices = (
  candidates: readonly MachineOverrideCandidate[],
  hostEnv: Readonly<Record<string, string>>,
) =>
  candidates.some(({ key }) => machineKeyNeedsConnectionChoices(key, hostEnv));

/**
 * Registers the managed launch with the resolved URLs and replaces each
 * connection-auth server, in place, with its relay entry: the relay URL and
 * the capability as a bearer header, with OpenCode's own OAuth off. A
 * machine-override server is named in the registration instead and pointed
 * at the connector's server with the host's own key (see
 * `applyMachineOverrides`). Returns the capabilities and override keys for
 * the log masker.
 */
async function pointAtManagedRelay(input: {
  servers: ResolvedOpenCodeMcpServers;
  connectionAuth: readonly ResolvedConnectionAuth[];
  remotesWithoutAuth: readonly { key: string; url: string }[];
  registerManagedLaunch: RegisterLaunchServers | undefined;
  sessionId: string;
  hostEnv: Readonly<Record<string, string>>;
}): Promise<string[]> {
  const overrides = machineOverrideCandidates(
    input.connectionAuth,
    input.hostEnv,
  );
  const overrideKeys = new Set(overrides.map(({ auth }) => auth.key));
  const relayed = input.connectionAuth.filter(
    ({ key }) => !overrideKeys.has(key),
  );
  const keys = relayed.map(({ key }) => key);
  if (keys.length > 0 && !input.registerManagedLaunch) {
    throw new Error(
      `MCP servers ${keys.map((key) => `"${key}"`).join(", ")} use a managed connection, which this launch can't register.`,
    );
  }
  const registration = await registerLaunch({
    ...input,
    relayed,
    overrides,
  });
  const secretValues: string[] = [];
  for (const key of keys) {
    const entry = registration.entries[key];
    const server = input.servers[key];
    if (!entry || server?.type !== "remote") {
      throw new Error(
        `The managed launch registration returned no relay entry for MCP server "${key}".`,
      );
    }
    input.servers[key] = {
      ...server,
      url: entry.relayUrl,
      headers: { Authorization: `Bearer ${entry.capability}` },
      oauth: false,
    };
    secretValues.push(entry.capability);
  }
  if (keys.length > 0) {
    logWork("runtime", "Managed connection MCP servers point at the relay", {
      sessionId: input.sessionId,
      keys,
    });
  }
  secretValues.push(
    ...applyMachineOverrides({
      servers: input.servers,
      overrides,
      hostEnv: input.hostEnv,
      connectionChoices: registration.connectionChoices,
      sessionId: input.sessionId,
    }),
  );
  return secretValues;
}

const NO_REGISTRATION: ManagedLaunchResult = {
  entries: {},
  connectionChoices: {},
};

/**
 * Registers the launch when a server is relayed, or when an override leaves
 * an option to the project connection's choice. A registration made only for
 * those choices that fails is logged, and the overrides fall back to each
 * option's default.
 */
async function registerLaunch(input: {
  relayed: readonly ResolvedConnectionAuth[];
  overrides: readonly MachineOverrideCandidate[];
  remotesWithoutAuth: readonly { key: string; url: string }[];
  registerManagedLaunch: RegisterLaunchServers | undefined;
  sessionId: string;
  hostEnv: Readonly<Record<string, string>>;
}): Promise<ManagedLaunchResult> {
  const register = input.registerManagedLaunch;
  const forChoicesOnly = input.relayed.length === 0;
  if (
    !register ||
    (forChoicesOnly && !needsConnectionChoices(input.overrides, input.hostEnv))
  ) {
    return NO_REGISTRATION;
  }
  const request = register({
    entries: urlsByKey(input.relayed),
    remotesWithoutAuth: urlsByKey(input.remotesWithoutAuth),
    ...(input.overrides.length > 0
      ? { machineOverrides: input.overrides.map(({ auth }) => auth.key) }
      : {}),
  });
  if (!forChoicesOnly) {
    try {
      return await request;
    } catch (error) {
      if (error instanceof ManagedConnectionNotReadyError) {
        throw withMachineKeyFix(error, input.relayed);
      }
      throw error;
    }
  }
  try {
    return await request;
  } catch (error) {
    logWorkWarn(
      "runtime",
      "Could not read the project connection's options for a machine override; using each option's default",
      {
        sessionId: input.sessionId,
        error: error instanceof Error ? error.message : String(error),
      },
    );
    return NO_REGISTRATION;
  }
}

/**
 * A not-ready connection's error, naming as well the machine key that
 * would serve its entry (plan decision 18), when the entry has one.
 */
function withMachineKeyFix(
  error: ManagedConnectionNotReadyError,
  relayed: readonly ResolvedConnectionAuth[],
): ManagedConnectionNotReadyError {
  const auth = relayed.find(({ key }) => key === error.details.key);
  const fix =
    auth === undefined
      ? null
      : describeMachineKeyFix(connectionMachineKeys(auth));
  return fix === null ? error : error.withMachineKeyFix(fix);
}

/**
 * Points each override server, in place, at its connector's server for the
 * resolved option choices (host variable, then the project connection's
 * choice, then the default) with the method's headers filled from the
 * host's variables, OpenCode's own OAuth off. Logs the variable names and
 * where each option came from; returns the key values for the log masker.
 */
function applyMachineOverrides(input: {
  servers: ResolvedOpenCodeMcpServers;
  overrides: readonly MachineOverrideCandidate[];
  hostEnv: Readonly<Record<string, string>>;
  connectionChoices: ManagedLaunchResult["connectionChoices"];
  sessionId: string;
}): string[] {
  const secretValues: string[] = [];
  for (const { auth, key } of input.overrides) {
    const override = resolveMachineKey(
      auth.connection,
      key,
      input.hostEnv,
      input.connectionChoices[auth.key],
    );
    const server = input.servers[auth.key];
    if (!override.url || server?.type !== "remote") {
      throw new Error(
        `MCP server "${auth.key}" can't use this machine's own key for "${auth.connection}".`,
      );
    }
    input.servers[auth.key] = {
      ...server,
      url: override.url,
      headers: override.headers,
      oauth: false,
    };
    secretValues.push(...override.secretValues);
    logWork("runtime", "MCP server uses this machine's own key", {
      sessionId: input.sessionId,
      key: auth.key,
      connection: auth.connection,
      method: override.methodId,
      variables: override.envNames,
      options: Object.fromEntries(
        Object.entries(override.choices).map(([name, { source }]) => [
          name,
          source,
        ]),
      ),
    });
  }
  return secretValues;
}

/**
 * Throws when a server an agent's OpenCode would load uses
 * `{basic:USER_VAR:PASS_VAR}`: OpenCode can't read it, and the worker only
 * substitutes it for the MCP calls it makes itself. `defineStep` rejects it
 * first; this catches a hand-pushed definition.
 */
export function assertNoAgentBasicPlaceholders(
  servers: ResolvedOpenCodeMcpServers | null,
): void {
  const keys = Object.entries(servers ?? {}).flatMap(([key, server]) =>
    server.disabled !== true &&
    server.type === "remote" &&
    containsBasicPlaceholder(server.headers)
      ? [key]
      : [],
  );
  if (keys.length === 0) return;
  throw new ConfigurationError(
    `MCP servers ${keys.map((key) => `"${key}"`).join(", ")} use {basic:USER_VAR:PASS_VAR} in headers, which an agent's OpenCode can't read. Use them from a code step or an MCP tool step.`,
    "MCP_BASIC_PLACEHOLDER_AGENT_UNSUPPORTED",
  );
}

export type StepMcpLaunch = {
  servers: ResolvedOpenCodeMcpServers | null;
  stepEnv: Readonly<Record<string, string>> | undefined;
  /**
   * Secret values of variables inferred from the refs and the managed relay
   * capabilities, for the log masker.
   */
  secretValues: string[];
};

/**
 * Resolves the step env again with each ref's inferred variables when the
 * step names refs (`resolveMcpEnv` is set). Without `resolveMcpEnv` the
 * caller's `stepEnv` passes through untouched. Throws `MissingStepEnvError`
 * for any missing required variable.
 */
export function applyStepMcpEnv(input: {
  plan: StepMcpServerPlan;
  stepEnv: Readonly<Record<string, string>> | undefined;
  resolveMcpEnv: ((refs: readonly McpEnvRef[]) => ResolvedStepEnv) | undefined;
}): StepMcpLaunch {
  if (input.resolveMcpEnv === undefined) {
    return {
      servers: input.plan.servers,
      stepEnv: input.stepEnv,
      secretValues: input.plan.secretValues,
    };
  }
  const resolved = input.resolveMcpEnv(input.plan.refs);
  return {
    servers: input.plan.servers,
    stepEnv: resolved.stepEnv,
    secretValues: [...resolved.secretValues, ...input.plan.secretValues],
  };
}
