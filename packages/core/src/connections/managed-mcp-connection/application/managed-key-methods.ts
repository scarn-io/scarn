/**
 * The checks and server shapes a key connection to a connector shares,
 * whether the connector is a catalog connector or a project connector (ADR
 * 0035, ADR 0041): the `apiKey` method it names, the fields that method
 * needs, an HTTP API connector's server and its read-only switch.
 */
import {
  connectorSignInMethods,
  normalizeHttpBaseUrl,
  type ApiKeySignInMethod,
  type Connector,
  type HttpApiBackend,
} from "@scarn/sdk/connectors";
import { CoreValidationError } from "@scarn/core/lib/errors";
import type { SaveManagedKeyConnectionInput } from "../contracts/managed-key-connection-contracts";
import type { ManagedConnectionKeyFields } from "../contracts/managed-connection-key-fields";
import {
  isHttpConnectionServer,
  type ManagedConnectionServer,
  type ManagedHttpConnectionServer,
} from "../domain/managed-connection-server";

export const invalidKeyConnection = (
  message: string,
  code: string,
  meta?: Record<string, unknown>,
) => new CoreValidationError(message, code, meta);

/** The connector's `apiKey` method `methodId`; else 422 `MANAGED_CONNECTION_METHOD_INVALID`. */
export const apiKeyMethodOf = (
  connector: Pick<Connector, "label" | "auth">,
  methodId: string,
): ApiKeySignInMethod => {
  const method = connectorSignInMethods(connector).find(
    ([id]) => id === methodId,
  )?.[1];
  if (method?.type !== "apiKey") {
    throw invalidKeyConnection(
      `${connector.label} doesn't offer a key sign-in method "${methodId}"`,
      "MANAGED_CONNECTION_METHOD_INVALID",
    );
  }
  return method;
};

/** Every field of the method given and no other; else 422 `MANAGED_CONNECTION_KEY_FIELDS_INVALID`. */
export const keyFieldsFor = (
  method: ApiKeySignInMethod,
  fields: SaveManagedKeyConnectionInput["fields"],
): ManagedConnectionKeyFields => {
  const expected = Object.keys(method.fields);
  const missing = expected.filter((name) => fields[name] === undefined);
  const unknown = Object.keys(fields).filter(
    (name) => !expected.includes(name),
  );
  if (missing.length > 0 || unknown.length > 0) {
    throw invalidKeyConnection(
      `The method's fields are ${expected.join(", ")}; every one needs a secret and no other is accepted`,
      "MANAGED_CONNECTION_KEY_FIELDS_INVALID",
      { missing, unknown },
    );
  }
  return Object.fromEntries(
    expected.map((name) => [name, { project: fields[name]?.project ?? "" }]),
  );
};

/**
 * An HTTP API connector's server (ADR 0040): its base URL for the choices,
 * normalized, serving the backend's operations. It starts read-only; the
 * save decides the switch.
 */
export const httpKeyServerFor = (
  label: string,
  backend: HttpApiBackend,
  url: string | undefined,
): ManagedHttpConnectionServer => {
  const baseUrl = url === undefined ? null : normalizeHttpBaseUrl(url);
  if (baseUrl === null) {
    throw invalidKeyConnection(
      `${label} has no public HTTPS API a connection can use`,
      "MANAGED_CONNECTION_METHOD_INVALID",
    );
  }
  return {
    kind: "http",
    resource: baseUrl,
    definition: {
      baseUrl,
      operations: structuredClone(backend.operations),
      requestTool: false,
      readOnly: true,
    },
  };
};

/**
 * The read-only switch a save leaves an HTTP connection with: the body's
 * when given, else the existing connection's, else on. Sending it for an
 * MCP connector is 422 `MANAGED_CONNECTION_READ_ONLY_UNSUPPORTED`.
 */
export const withReadOnly = (
  server: ManagedConnectionServer,
  requested: boolean | undefined,
  existing: ManagedConnectionServer | undefined,
): ManagedConnectionServer => {
  if (!isHttpConnectionServer(server)) {
    if (requested !== undefined) {
      throw invalidKeyConnection(
        "Only an HTTP API connector has a read-only switch",
        "MANAGED_CONNECTION_READ_ONLY_UNSUPPORTED",
      );
    }
    return server;
  }
  const readOnly =
    requested ??
    (existing !== undefined && isHttpConnectionServer(existing)
      ? existing.definition.readOnly
      : true);
  return { ...server, definition: { ...server.definition, readOnly } };
};
