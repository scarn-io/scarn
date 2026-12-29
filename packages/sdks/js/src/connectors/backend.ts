/**
 * `Mcp` and `Http`: builders for a connector's `backend`, what serves it
 * (plan decision 3). Each returns the plain tagged object `defineConnector`
 * also accepts written out by hand, after checking what can be checked
 * without the connector. Templates naming the connector's options, and how
 * the backend combines with `auth`, are checked by `defineConnector`.
 *
 * Values the backend reads on the worker are written inline with `Env.*`
 * (plan decision 10): `environment` takes plain strings, `Env.value`,
 * `Env.inherit` and `Env.secret`; `headers` take those plus `Env.template`
 * and `Env.basic`, and a header's `Env.inherit` must name its variable with
 * `from`. Raw `{env:NAME}` and `{basic:A:B}` strings, `{{input.…}}` tokens
 * and `applies` are refused.
 */
import type { z } from "zod";
import {
  containsInputToken,
  ENV_VAR_NAME_PATTERN,
  isReservedEnvVarName,
} from "../env-vars";
import type {
  openCodeMcpProtocolSchema,
  openCodeMcpTimeoutSchema,
} from "../opencode-mcp";
import {
  isEnvPart,
  isEnvRef,
  isSecretLookingEnvName,
  reviveEnvRef,
  type EnvInherit,
  type EnvPart,
  type EnvRef,
  type EnvSecret,
  type EnvValue,
} from "../steps/env";
import { mcpBackendFieldProblems } from "../steps/mcp-server-config";
import { httpOperationsProblems, type HttpOperation } from "./http-operations";
import { AuthoringError } from "../pipelines/errors";

type McpSharedOptions = {
  readonly timeout?: z.input<typeof openCodeMcpTimeoutSchema>;
  readonly protocol?: z.input<typeof openCodeMcpProtocolSchema>;
  readonly codemode?: boolean;
};

/** An `environment` value: a literal, or an `Env.value`, `Env.inherit` or `Env.secret`. */
export type BackendEnvironmentValue =
  string | EnvValue | EnvInherit | EnvSecret;

/** A header value: a literal or any `Env.*` value, including `Env.template` and `Env.basic`. */
export type BackendHeaderValue = string | EnvRef;

export type McpRemoteOptions = McpSharedOptions & {
  readonly headers?: Readonly<Record<string, BackendHeaderValue>>;
};

export type McpLocalOptions = McpSharedOptions & {
  readonly environment?: Readonly<Record<string, BackendEnvironmentValue>>;
  readonly cwd?: string;
};

export type McpRefOptions = McpSharedOptions & {
  readonly disabled?: boolean;
};

/** A remote MCP server; `url` may use `{option}` templates. */
export type McpRemoteBackend = McpRemoteOptions & {
  readonly type: "mcp-remote";
  readonly url: string;
};

/** A local MCP server the worker starts; it can't use a connection. */
export type McpLocalBackend = McpLocalOptions & {
  readonly type: "mcp-local";
  readonly command: readonly string[];
};

/** A server defined in the repo's own MCP config, by its name there. */
export type McpRefBackend = McpRefOptions & {
  readonly type: "mcp-ref";
  readonly name: string;
};

/** A REST API the relay serves as MCP (ADR 0040); `baseUrl` may use `{option}` templates. */
export type HttpApiBackend = {
  readonly type: "http-api";
  readonly baseUrl: string;
  readonly operations: readonly HttpOperation[];
};

export type ConnectorBackend =
  McpRemoteBackend | McpLocalBackend | McpRefBackend | HttpApiBackend;

export type ConnectorBackendType = ConnectorBackend["type"];

/** Where an inline `Env.*` value sits in a backend. */
export type BackendEnvPosition = "environment" | "headers";

/**
 * One `Env.value`, `Env.inherit` or `Env.secret` a backend reads, with the
 * `environment` variable or header it sits in. A part of an `Env.template`
 * or `Env.basic` is listed on its own, with the header it belongs to.
 */
export type BackendEnvRef = {
  readonly position: BackendEnvPosition;
  /** The variable's name in `environment`, or the header's name. */
  readonly key: string;
  readonly ref: EnvPart;
};

const BACKEND_TYPES: readonly ConnectorBackendType[] = [
  "mcp-remote",
  "mcp-local",
  "mcp-ref",
  "http-api",
];
const RAW_PLACEHOLDER_PATTERN = /\{(?:env|basic):[^}]*\}/u;
const CREDENTIAL_HEADER_PATTERN = /AUTHORIZATION|COOKIE/i;

function isSecretLookingName(
  name: string,
  position: BackendEnvPosition,
): boolean {
  return (
    isSecretLookingEnvName(name) ||
    (position === "headers" && CREDENTIAL_HEADER_PATTERN.test(name))
  );
}

function partsOf(ref: EnvRef): EnvPart[] {
  if (ref.kind === "template") return [...ref.values];
  if (ref.kind === "basic") return [ref.user, ref.pass];
  return [ref];
}

/**
 * Every inline `Env.value`, `Env.inherit` and `Env.secret` in a backend, in
 * `environment` then `headers` order. Plain strings are left out.
 */
export function connectorBackendEnvRefs(
  backend: ConnectorBackend,
): BackendEnvRef[] {
  const entries: [BackendEnvPosition, string, BackendHeaderValue][] = [];
  if (backend.type === "mcp-local") {
    for (const [key, value] of Object.entries(backend.environment ?? {})) {
      entries.push(["environment", key, value]);
    }
  }
  if (backend.type === "mcp-remote") {
    for (const [key, value] of Object.entries(backend.headers ?? {})) {
      entries.push(["headers", key, value]);
    }
  }
  return entries.flatMap(([position, key, value]) =>
    isEnvRef(value)
      ? partsOf(value).map((ref) => ({ position, key, ref }))
      : [],
  );
}

function reviveValues<T>(
  values: Readonly<Record<string, T>> | undefined,
): Record<string, T> | undefined {
  if (values === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, reviveEnvRef(value)]),
  );
}

/**
 * A copy of `backend` whose `Env.*` values went through JSON rebuilt with
 * their helpers (see `reviveEnvRef`), so a stored or hand-copied backend
 * passes the same checks as one written with `Env.*`.
 */
export function reviveConnectorBackend<T extends ConnectorBackend>(
  backend: T,
): T {
  if (backend.type === "mcp-local" && backend.environment !== undefined) {
    return { ...backend, environment: reviveValues(backend.environment) };
  }
  if (backend.type === "mcp-remote" && backend.headers !== undefined) {
    return { ...backend, headers: reviveValues(backend.headers) };
  }
  return backend;
}

function rawPlaceholderProblem(at: string, text: string): string | undefined {
  if (!RAW_PLACEHOLDER_PATTERN.test(text)) return undefined;
  return `${at}: raw {env:NAME} and {basic:A:B} strings are refused; write Env.secret("NAME") for a project secret or Env.inherit({ from: "NAME" }) for a machine value${at.includes(".headers.") ? ", and Env.basic(user, pass) for Basic credentials" : ""}`;
}

function literalProblems(
  at: string,
  text: string,
  secretLooking = false,
): string[] {
  const problems: string[] = [];
  const raw = rawPlaceholderProblem(at, text);
  if (raw !== undefined) problems.push(raw);
  if (containsInputToken(text)) {
    problems.push(
      `${at}: a connector isn't tied to a step's input; {{input.…}} is refused`,
    );
  }
  if (problems.length === 0 && secretLooking) {
    problems.push(
      `${at}: a static value on a secret-looking name would be stored in plaintext; use Env.secret or Env.inherit({ secret: true }), or Env.value({ value, unsafeAllowStatic: true }) if it is not actually secret`,
    );
  }
  return problems;
}

function variableNameProblems(at: string, name: string): string[] {
  if (!ENV_VAR_NAME_PATTERN.test(name)) {
    return [
      `${at}: "${name}" must be a variable name matching ${String(ENV_VAR_NAME_PATTERN)}`,
    ];
  }
  if (isReservedEnvVarName(name)) {
    return [`${at}: "${name}" is reserved for Scarn`];
  }
  return [];
}

function partProblems(
  at: string,
  name: string,
  part: EnvPart,
  position: BackendEnvPosition,
): string[] {
  const problems: string[] = [];
  if (part.applies !== "agent") {
    problems.push(
      `${at}: applies is refused; a connector's values only go to its server`,
    );
  }
  if (part.kind === "value") {
    if (part.secret) {
      problems.push(
        `${at}: Env.value with secret would be stored in plaintext; use Env.secret or Env.inherit({ secret: true })`,
      );
    }
    problems.push(
      ...literalProblems(
        at,
        part.value,
        !part.unsafeAllowStatic && isSecretLookingName(name, position),
      ),
    );
  } else if (part.kind === "secret") {
    problems.push(
      ...variableNameProblems(`${at}: Env.secret`, part.secretName),
    );
  } else if (part.from === undefined) {
    if (position === "headers") {
      problems.push(
        `${at}: a header's Env.inherit must name its variable with from`,
      );
    }
  } else {
    problems.push(
      ...variableNameProblems(`${at}: Env.inherit from`, part.from),
    );
  }
  return problems;
}

function valueProblems(
  at: string,
  name: string,
  // eslint-disable-next-line local/no-unknown-parameter-type -- checks author-supplied values
  value: unknown,
  position: BackendEnvPosition,
): string[] {
  if (typeof value === "string") {
    return literalProblems(at, value, isSecretLookingName(name, position));
  }
  if (!isEnvRef(value)) {
    return [`${at}: must be a string or an Env.* value`];
  }
  if (isEnvPart(value)) return partProblems(at, name, value, position);
  if (position === "environment") {
    return [
      `${at}: Env.${value.kind} is only for headers; an environment value is a string, Env.value, Env.inherit or Env.secret`,
    ];
  }
  const problems: string[] = [];
  if (value.kind === "template") {
    value.strings.forEach((text) => {
      problems.push(...literalProblems(at, text));
    });
  }
  partsOf(value).forEach((part) => {
    problems.push(...partProblems(at, name, part, position));
  });
  return problems;
}

function recordProblems(
  at: string,
  values: Readonly<Record<string, unknown>> | undefined,
  position: BackendEnvPosition,
): string[] {
  if (values === undefined) return [];
  return Object.entries(values).flatMap(([key, value]) => [
    ...(position === "environment"
      ? variableNameProblems(`${at}.${key}`, key)
      : key.trim() === ""
        ? [`${at}: a header name must not be empty`]
        : []),
    ...valueProblems(`${at}.${key}`, key, value, position),
  ]);
}

function fieldProblems(
  at: string,
  type: "remote" | "local" | "ref",
  fields: Readonly<Record<string, unknown>>,
): string[] {
  return mcpBackendFieldProblems(type, fields).map(
    (problem) => `${at}${problem}`,
  );
}

function withoutKeys(
  backend: object,
  keys: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(backend).filter(([key]) => !keys.includes(key)),
  );
}

/**
 * Problems with a backend on its own, each prefixed with `at`: its type, its
 * OpenCode fields, and every `environment` and `headers` value (plan
 * decision 10). `defineConnector` checks an `http-api` backend's operations
 * again against the headers its sign-in methods set, and its base URLs.
 */
export function connectorBackendProblems(
  authored: ConnectorBackend,
  at = "backend",
): string[] {
  const backend = reviveConnectorBackend(authored);
  const type = (backend as { type?: unknown }).type;
  if (!BACKEND_TYPES.includes(type as ConnectorBackendType)) {
    return [
      `${at}.type must be one of ${BACKEND_TYPES.map((item) => `"${item}"`).join(", ")}`,
    ];
  }
  switch (backend.type) {
    case "mcp-remote": {
      const problems = fieldProblems(
        at,
        "remote",
        withoutKeys(backend, ["type", "headers"]),
      );
      if (typeof backend.url === "string") {
        const raw = rawPlaceholderProblem(`${at}.url`, backend.url);
        if (raw !== undefined) problems.push(raw);
      }
      return [
        ...problems,
        ...recordProblems(`${at}.headers`, backend.headers, "headers"),
      ];
    }
    case "mcp-local": {
      const problems = fieldProblems(
        at,
        "local",
        withoutKeys(backend, ["type", "environment"]),
      );
      const strings = [
        ...(Array.isArray(backend.command)
          ? backend.command.map(
              (part, index) =>
                [`${at}.command.${String(index)}`, part] as const,
            )
          : []),
        ...(typeof backend.cwd === "string"
          ? [[`${at}.cwd`, backend.cwd] as const]
          : []),
      ];
      for (const [path, text] of strings) {
        if (typeof text !== "string") continue;
        const raw = rawPlaceholderProblem(path, text);
        if (raw !== undefined) problems.push(raw);
      }
      return [
        ...problems,
        ...recordProblems(
          `${at}.environment`,
          backend.environment,
          "environment",
        ),
      ];
    }
    case "mcp-ref": {
      const problems: string[] = [];
      if (typeof backend.name !== "string" || backend.name.trim() === "") {
        problems.push(`${at}.name must be a non-empty string`);
      }
      for (const field of ["environment", "headers"]) {
        if (field in backend) {
          problems.push(
            `${at}.${field}: a ref takes no ${field}; the repo's MCP config declares the server's own {env:} values`,
          );
        }
      }
      return [
        ...problems,
        ...fieldProblems(
          at,
          "ref",
          withoutKeys(backend, ["type", "name", "environment", "headers"]),
        ),
      ];
    }
    case "http-api": {
      const problems: string[] = [];
      if (typeof backend.baseUrl !== "string") {
        problems.push(`${at}.baseUrl must be a string`);
      }
      if (!Array.isArray(backend.operations)) {
        problems.push(`${at}.operations must be a list`);
      } else {
        problems.push(
          ...httpOperationsProblems(backend.operations).map(
            (problem) => `${at}.${problem}`,
          ),
        );
      }
      return problems;
    }
  }
}

function checked<T extends ConnectorBackend>(builder: string, backend: T): T {
  const problems = connectorBackendProblems(backend, builder);
  if (problems.length > 0)
    throw new AuthoringError("CONNECTOR_BACKEND_INVALID", problems.join("; "));
  return backend;
}

export const Mcp = {
  /** A remote MCP server (streamable HTTP). `url` may use `{option}` templates. */
  remote(url: string, options: McpRemoteOptions = {}): McpRemoteBackend {
    return checked("Mcp.remote()", { type: "mcp-remote", url, ...options });
  },

  /** A local MCP server the worker starts (stdio). It can't use a connection. */
  local(
    command: readonly string[],
    options: McpLocalOptions = {},
  ): McpLocalBackend {
    return checked("Mcp.local()", {
      type: "mcp-local",
      command: [...command],
      ...options,
    });
  },

  /** A server defined in the repo's own MCP config, by its name there. */
  ref(name: string, options: McpRefOptions = {}): McpRefBackend {
    return checked("Mcp.ref()", { type: "mcp-ref", name, ...options });
  },
};

export const Http = {
  /** A REST API the relay serves as MCP from its operations. */
  api(options: {
    readonly baseUrl: string;
    readonly operations: readonly HttpOperation[];
  }): HttpApiBackend {
    return checked("Http.api()", {
      type: "http-api",
      baseUrl: options.baseUrl,
      operations: [...options.operations],
    });
  },
};
