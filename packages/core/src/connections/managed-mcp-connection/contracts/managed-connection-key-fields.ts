/**
 * Where a key connection's field takes its value from. Only a project
 * secret, by name, for now; a user's secret (`{ user: secretId }`) joins the
 * union with user secrets. A field never holds a value itself.
 */
export type ManagedConnectionSecretRef = { readonly project: string };

/** A key connection's fields (field name → the secret it reads). */
export type ManagedConnectionKeyFields = Readonly<
  Record<string, ManagedConnectionSecretRef>
>;

/**
 * A custom key connection's header templates (header name → template), each
 * `{field}` placeholder naming one of its fields. Catalog key connections
 * have none: their method's templates come from the catalog.
 */
export type ManagedConnectionKeyHeaders = Readonly<Record<string, string>>;

/** The sign-in method id every OAuth connection, and every row written before methods, has. */
export const MANAGED_CONNECTION_OAUTH_METHOD = "oauth";

/** The method id of a custom key connection: its own header templates, no catalog method. */
export const MANAGED_CONNECTION_CUSTOM_KEY_METHOD = "custom";

/** The project secret names `keyFields` reads, without repeats. */
export const projectSecretNamesOf = (
  keyFields: ManagedConnectionKeyFields,
): string[] => [
  ...new Set(Object.values(keyFields).map((reference) => reference.project)),
];

/** Whether `keyFields` reads the project secret `name`. */
export const keyFieldsReadProjectSecret = (
  keyFields: ManagedConnectionKeyFields,
  name: string,
): boolean =>
  Object.values(keyFields).some((reference) => reference.project === name);

/** The same fields in a stable order, for comparing two field maps. */
export const managedKeyFieldsKey = (
  keyFields: ManagedConnectionKeyFields | null,
): string =>
  keyFields === null
    ? "null"
    : JSON.stringify(
        Object.entries(keyFields)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([field, reference]) => [field, reference.project]),
      );
