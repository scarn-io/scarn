import type {
  GetApiProjectsByProjectIdConnectorsResponse,
  PutApiProjectsByProjectIdConnectorsByConnectorIdKeyConnectionCliResponse,
  PutApiProjectsByProjectIdCustomKeyConnectionsByNameCliResponse,
} from "@scarn/sdk/client";
import { CliError } from "./cli-error";
import {
  assertNotOrphaned,
  knownConnectorIds,
} from "./connections-project-connectors";

/**
 * `scarn connections set-key`: save a catalog or project connector's key
 * connection whose fields point at project secrets by name (ADR 0035, decision 10). The
 * CLI only names secrets; it never reads or sends a value. Save the value
 * first in project settings → Secrets.
 *
 * `scarn connections add-key`: the same for an MCP server outside the
 * catalog (decision 8), with its URL and header templates whose `{field}`
 * placeholders each read a project secret.
 */

export type ProjectConnector =
  GetApiProjectsByProjectIdConnectorsResponse[number];

export type SavedKeyConnection =
  PutApiProjectsByProjectIdConnectorsByConnectorIdKeyConnectionCliResponse;

export type KeyConnectionBody = {
  method: string;
  optionChoices?: Record<string, string>;
  fields: Record<string, { project: string }>;
  readOnly?: boolean;
};

export type SavedCustomKeyConnection =
  PutApiProjectsByProjectIdCustomKeyConnectionsByNameCliResponse;

export type CustomKeyConnectionBody = {
  url: string;
  headers: Record<string, string>;
  fields: Record<string, { project: string }>;
};

export interface KeyConnectionsApi {
  listConnectors(projectId: string): Promise<ProjectConnector[]>;
  saveKeyConnection(input: {
    projectId: string;
    connectorId: string;
    body: KeyConnectionBody;
  }): Promise<SavedKeyConnection>;
  saveCustomKeyConnection(input: {
    projectId: string;
    name: string;
    body: CustomKeyConnectionBody;
  }): Promise<SavedCustomKeyConnection>;
}

/** Parses repeated `name=value` flags; a repeat or a missing `=` is an error. */
export function parseAssignments(
  flag: string,
  values: readonly string[],
): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (const value of values) {
    const at = value.indexOf("=");
    const name = at < 0 ? "" : value.slice(0, at).trim();
    const assigned = at < 0 ? "" : value.slice(at + 1).trim();
    if (name === "" || assigned === "") {
      throw new CliError(
        "connection_key_invalid",
        `--${flag} takes name=value, got "${value}".`,
      );
    }
    if (name in parsed) {
      throw new CliError(
        "connection_key_invalid",
        `--${flag} ${name} is given more than once.`,
      );
    }
    parsed[name] = assigned;
  }
  return parsed;
}

type KeyMethod = ProjectConnector["auth"][number];

const keyMethods = (connector: ProjectConnector): KeyMethod[] =>
  connector.auth.filter(
    (method) => method.type === "apiKey" && method.available,
  );

const describeMethod = (method: KeyMethod) =>
  `${method.id} (${method.fields.map((field) => field.name).join(", ")})`;

const fieldUsage = (method: KeyMethod) =>
  method.fields
    .map((field) => `--field ${field.name}=<secret name> (${field.label})`)
    .join(" ");

/**
 * The request body for `connectorId`'s key connection, checked against the
 * catalog so a mistake names what's expected: the method defaults to the
 * connector's only key method, and every field of it needs a secret name.
 */
export function keyConnectionBody(
  connectors: readonly ProjectConnector[],
  input: {
    connectorId: string;
    method: string | undefined;
    fields: Record<string, string>;
    options: Record<string, string>;
  },
): KeyConnectionBody {
  const connector = connectors.find((each) => each.id === input.connectorId);
  if (connector === undefined) {
    throw new CliError(
      "connection_key_invalid",
      `There's no connector named "${input.connectorId}". ${knownConnectorIds(connectors)}`,
    );
  }
  assertNotOrphaned(connector);
  const methods = keyMethods(connector);
  if (methods.length === 0) {
    throw new CliError(
      "connection_key_invalid",
      `${connector.label} doesn't sign in with a key. Use \`scarn connections connect ${connector.id}\` instead.`,
    );
  }
  const method =
    input.method === undefined
      ? methods.length === 1
        ? methods[0]
        : undefined
      : methods.find((each) => each.id === input.method);
  if (method === undefined) {
    throw new CliError(
      "connection_key_invalid",
      input.method === undefined
        ? `${connector.label} has several key methods; pass --method: ${methods.map(describeMethod).join("; ")}.`
        : `${connector.label} has no key method "${input.method}". Methods: ${methods.map(describeMethod).join("; ")}.`,
    );
  }
  const expected = method.fields.map((field) => field.name);
  const missing = expected.filter((name) => !(name in input.fields));
  const unknown = Object.keys(input.fields).filter(
    (name) => !expected.includes(name),
  );
  if (missing.length > 0 || unknown.length > 0) {
    throw new CliError(
      "connection_key_invalid",
      `${connector.label}'s ${method.id} method needs ${fieldUsage(method)}${unknown.length > 0 ? `; it has no field ${unknown.join(", ")}` : ""}.`,
    );
  }
  for (const [name, choice] of Object.entries(input.options)) {
    const option = connector.options.find((each) => each.name === name);
    if (option === undefined) {
      throw new CliError(
        "connection_key_invalid",
        `${connector.label} has no option "${name}"${connector.options.length > 0 ? `. Options: ${connector.options.map((each) => each.name).join(", ")}` : ""}.`,
      );
    }
    if (!(choice in option.choices)) {
      throw new CliError(
        "connection_key_invalid",
        `--option ${name} must be one of ${Object.keys(option.choices).join(", ")}.`,
      );
    }
  }
  return {
    method: method.id,
    ...(Object.keys(input.options).length > 0
      ? { optionChoices: input.options }
      : {}),
    fields: Object.fromEntries(
      expected.map((name) => [name, { project: input.fields[name] ?? "" }]),
    ),
  };
}

/** Lines describing a saved key connection: never a value, only secret names. */
export function savedKeyConnectionLines(saved: SavedKeyConnection): string[] {
  const choices = Object.entries(saved.optionChoices)
    .map(([name, choice]) => `${name}=${choice}`)
    .join(", ");
  return [
    `Saved the ${saved.label} connection "${saved.name}" (method ${saved.method}${choices ? `, ${choices}` : ""}).`,
    ...Object.entries(saved.fields).map(
      ([field, reference]) => `  ${field}: project secret ${reference.project}`,
    ),
    ...(saved.readOnly === null
      ? []
      : [
          saved.readOnly
            ? "Read-only: only its read operations are served (--allow-writes serves the rest)."
            : "Writes allowed: every operation is served.",
        ]),
    "Steps in this project can use it now.",
  ];
}

/** Saves the key connection and returns what to print. */
export async function setKeyConnection(
  api: KeyConnectionsApi,
  input: {
    projectId: string;
    connectorId: string;
    method: string | undefined;
    fields: readonly string[];
    options: readonly string[];
    /** An HTTP API connector's read-only switch; absent keeps the current setting. */
    readOnly?: boolean | undefined;
  },
): Promise<string[]> {
  const fields = parseAssignments("field", input.fields);
  const options = parseAssignments("option", input.options);
  const body = keyConnectionBody(await api.listConnectors(input.projectId), {
    connectorId: input.connectorId,
    method: input.method,
    fields,
    options,
  });
  const saved = await api.saveKeyConnection({
    projectId: input.projectId,
    connectorId: input.connectorId,
    body:
      input.readOnly === undefined
        ? body
        : { ...body, readOnly: input.readOnly },
  });
  return savedKeyConnectionLines(saved);
}

const PLACEHOLDER = /\{([^{}]*)\}/gu;

/**
 * The request body for a custom key connection, checked so a mistake names
 * what's expected: every `{placeholder}` in a header needs a `--field`, and
 * every `--field` must be used by a header.
 */
export function customKeyConnectionBody(input: {
  url: string;
  headers: Record<string, string>;
  fields: Record<string, string>;
}): CustomKeyConnectionBody {
  if (Object.keys(input.headers).length === 0) {
    throw new CliError(
      "connection_key_invalid",
      "Pass at least one --header, such as --header 'Authorization=Bearer {token}'.",
    );
  }
  const used = new Set(
    Object.values(input.headers).flatMap((template) =>
      [...template.matchAll(PLACEHOLDER)].map((match) => match[1] ?? ""),
    ),
  );
  const missing = [...used].filter((name) => !(name in input.fields));
  const unused = Object.keys(input.fields).filter((name) => !used.has(name));
  if (missing.length > 0 || unused.length > 0) {
    throw new CliError(
      "connection_key_invalid",
      [
        missing.length > 0
          ? `The headers use ${missing.map((name) => `{${name}}`).join(", ")}; pass ${missing.map((name) => `--field ${name}=<secret name>`).join(" ")}.`
          : "",
        unused.length > 0
          ? `No header uses the field ${unused.join(", ")}.`
          : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
  }
  return {
    url: input.url,
    headers: input.headers,
    fields: Object.fromEntries(
      Object.entries(input.fields).map(([name, secret]) => [
        name,
        { project: secret },
      ]),
    ),
  };
}

/** Lines describing a saved custom key connection: never a value, only secret names. */
export function savedCustomKeyConnectionLines(
  saved: SavedCustomKeyConnection,
): string[] {
  return [
    `Saved the key connection "${saved.name}" to ${saved.resource}.`,
    ...Object.entries(saved.headers).map(
      ([header, template]) => `  ${header}: ${template}`,
    ),
    ...Object.entries(saved.fields).map(
      ([field, reference]) =>
        `  {${field}}: project secret ${reference.project}`,
    ),
    "Steps in this project can use it now.",
  ];
}

/** Saves the custom key connection `name` and returns what to print. */
export async function addKeyConnection(
  api: KeyConnectionsApi,
  input: {
    projectId: string;
    name: string;
    url: string;
    headers: readonly string[];
    fields: readonly string[];
  },
): Promise<string[]> {
  const body = customKeyConnectionBody({
    url: input.url,
    headers: parseAssignments("header", input.headers),
    fields: parseAssignments("field", input.fields),
  });
  const saved = await api.saveCustomKeyConnection({
    projectId: input.projectId,
    name: input.name,
    body,
  });
  return savedCustomKeyConnectionLines(saved);
}
