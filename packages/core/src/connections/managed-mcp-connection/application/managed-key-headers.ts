import {
  connectorById,
  defaultConnectorChoices,
  fillConnectorTemplate,
} from "@scarn/sdk/connectors";
import { CoreError } from "@scarn/core/lib/errors";
import type { ManagedConnectionEntity } from "../domain/managed-connection-entity";
import { isHttpConnectionServer } from "../domain/managed-connection-server";
import {
  projectSecretNamesOf,
  type ManagedConnectionKeyFields,
  type ManagedConnectionKeyHeaders,
} from "../contracts/managed-connection-key-fields";
import type { ManagedKeySecrets } from "./managed-key-secrets";

/** The key connection's headers can't be built: a secret is gone or the catalog no longer has its method. */
export const managedKeyCredentialsUnavailable = () =>
  new CoreError({
    code: "MANAGED_CONNECTION_KEY_UNAVAILABLE",
    message:
      "The connection's key can't be used: a secret it reads is missing or its sign-in method is no longer offered. Save the connection again.",
    status: 409,
  });

/** What a key connection's headers are built from; null for an OAuth connection. */
export type ManagedKeyCredential = Pick<
  ManagedConnectionEntity,
  "projectId" | "preset" | "method" | "optionChoices"
> & {
  keyFields: ManagedConnectionKeyFields;
  keyHeaders: ManagedConnectionKeyHeaders | null;
  /** An HTTP connection's query-string templates; null when it has none. */
  keyQuery?: Readonly<Record<string, string>> | null;
};

export const managedKeyCredentialOf = (
  connection: ManagedConnectionEntity,
): ManagedKeyCredential | null =>
  connection.keyFields === null
    ? null
    : {
        projectId: connection.projectId,
        preset: connection.preset,
        method: connection.method,
        optionChoices: connection.optionChoices,
        keyFields: connection.keyFields,
        keyHeaders: connection.keyHeaders,
        keyQuery: isHttpConnectionServer(connection.server)
          ? (connection.server.definition.authQuery ?? null)
          : null,
      };

/** Each header or query template filled from `values`. */
const fillTemplates = (
  templates: Readonly<Record<string, string>>,
  values: Readonly<Record<string, string>>,
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(templates).map(([header, template]) => [
      header,
      fillConnectorTemplate(template, values),
    ]),
  );

/** Each of `fields` read from the secret it points at; throws when one is gone. */
const readFieldValues = async (
  connection: ManagedKeyCredential,
  fields: readonly string[],
  secrets: ManagedKeySecrets,
): Promise<Record<string, string>> => {
  const values = await secrets.readProjectSecretValues(
    connection.projectId,
    projectSecretNamesOf(connection.keyFields),
  );
  const filled: Record<string, string> = {};
  for (const field of fields) {
    const reference = connection.keyFields[field];
    const value =
      reference === undefined ? undefined : values.get(reference.project);
    if (value === undefined) {
      throw managedKeyCredentialsUnavailable();
    }
    filled[field] = value;
  }
  return filled;
};

/** A key connection's filled headers and query keys, and the secret values they were filled from. */
export type ManagedKeyAuth = {
  headers: Record<string, string>;
  /** Query keys an HTTP connection's key sends (`?api_key=`); empty otherwise. */
  query: Record<string, string>;
  /** Every field value read from a secret, for redaction. Never log or return them. */
  secretValues: string[];
};

/**
 * The headers a key connection sends. A catalog key connection fills its
 * method's header templates from the field values (read from the secrets
 * the fields point at) and the connection's option choices (defaults for
 * the rest); a custom key connection fills its own templates from its
 * fields, and an HTTP connection its query-string templates too. Server-only: the result holds secret values and must never be
 * logged or returned. Throws {@link managedKeyCredentialsUnavailable} when a
 * secret is missing, or the connector or method is gone from the catalog.
 */
export const managedKeyAuth = async (
  connection: ManagedKeyCredential,
  secrets: ManagedKeySecrets,
): Promise<ManagedKeyAuth> => {
  if (connection.preset === null) {
    if (connection.keyHeaders === null) {
      throw managedKeyCredentialsUnavailable();
    }
    const values = await readFieldValues(
      connection,
      Object.keys(connection.keyFields),
      secrets,
    );
    try {
      return {
        headers: fillTemplates(connection.keyHeaders, values),
        query: fillTemplates(connection.keyQuery ?? {}, values),
        secretValues: Object.values(values),
      };
    } catch {
      throw managedKeyCredentialsUnavailable();
    }
  }
  const connector = connectorById(connection.preset);
  const method = connector?.auth?.[connection.method];
  if (connector === undefined || method?.type !== "apiKey") {
    throw managedKeyCredentialsUnavailable();
  }
  const values = await readFieldValues(
    connection,
    Object.keys(method.fields),
    secrets,
  );
  return {
    headers: fillTemplates(method.headers, {
      ...defaultConnectorChoices(connector),
      ...connection.optionChoices,
      ...values,
    }),
    query: {},
    secretValues: Object.values(values),
  };
};

/** {@link managedKeyAuth}'s headers. */
export const managedKeyHeaders = async (
  connection: ManagedKeyCredential,
  secrets: ManagedKeySecrets,
): Promise<Record<string, string>> =>
  (await managedKeyAuth(connection, secrets)).headers;
