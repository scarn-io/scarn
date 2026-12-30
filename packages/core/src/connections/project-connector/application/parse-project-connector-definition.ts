/**
 * Reads a project connector definition that arrived as JSON (plan decisions
 * 12–14), for push. `projectConnectorDefinitionSchema` checks the shape;
 * `connectorConfigProblems` then applies every rule `defineConnector`
 * applies to the definition in its record shape (`projectConnectorConfig`),
 * after the backend's `Env.*` values are revived, and each health check is
 * checked against the tool health-check format. A key listed twice in one
 * list (an option, a choice, a method, a field or a check) is a problem.
 */
import { z } from "zod";
import { currentCatalogConnectorId } from "@scarn/shared-core/connections";
import {
  connectorConfigProblems,
  projectConnectorConfig,
  reviveConnectorBackend,
  type ProjectConnectorDefinition,
} from "@scarn/sdk/connectors";
import {
  projectConnectorDefinitionSchema,
  projectConnectorHealthCheckSchema,
} from "../contracts/project-connector-definition-format";

export type ParseProjectConnectorResult =
  | { readonly success: true; readonly definition: ProjectConnectorDefinition }
  | {
      readonly success: false;
      /**
       * `CONNECTOR_ID_RESERVED` for a catalog connector's id,
       * `PROJECT_CONNECTOR_AUTH_UNSUPPORTED` for a sign-in method a project
       * connector can't have, `PROJECT_CONNECTOR_INVALID` otherwise.
       */
      readonly code:
        | "CONNECTOR_ID_RESERVED"
        | "PROJECT_CONNECTOR_AUTH_UNSUPPORTED"
        | "PROJECT_CONNECTOR_INVALID";
      readonly problems: readonly string[];
    };

const rawAuthSchema = z.looseObject({ auth: z.array(z.unknown()) });
const githubAppMethodSchema = z.looseObject({
  type: z.literal("githubApp"),
  id: z.unknown().optional(),
});

/**
 * The raw `auth` entries that sign in with `githubApp` (plan Decision 3),
 * checked before the shape so a definition that is otherwise malformed is
 * still refused for them. Such a method signs in with the project's GitHub
 * App installation, whose token must only reach `api.github.com`, so only
 * the catalog `github-app` connector can have it.
 */
const unsupportedAuthProblems = (json: object): string[] => {
  const raw = rawAuthSchema.safeParse(json);
  if (!raw.success) return [];
  return raw.data.auth.flatMap((entry, index) => {
    const method = githubAppMethodSchema.safeParse(entry);
    if (!method.success) return [];
    const name =
      typeof method.data.id === "string" ? method.data.id : String(index);
    return [
      `auth.${name}: a project connector can't sign in with "githubApp"; only the catalog "github-app" connector uses the project's GitHub App installation`,
    ];
  });
};

const issueProblems = (error: z.ZodError, at: readonly string[] = []) =>
  error.issues.map((issue) => {
    const path = [...at, ...issue.path.map(String)];
    return path.length > 0
      ? `${path.join(".")}: ${issue.message}`
      : issue.message;
  });

const duplicateProblems = (at: string, keys: readonly string[]): string[] => {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const key of keys) {
    if (seen.has(key)) problems.push(`${at}: "${key}" is listed twice`);
    seen.add(key);
  }
  return problems;
};

const duplicateKeyProblems = (
  definition: ProjectConnectorDefinition,
): string[] => [
  ...duplicateProblems(
    "options",
    definition.options.map((option) => option.name),
  ),
  ...definition.options.flatMap((option) =>
    duplicateProblems(
      `options.${option.name}.choices`,
      option.choices.map((choice) => choice.value),
    ),
  ),
  ...duplicateProblems(
    "auth",
    (definition.auth ?? []).map((method) => method.id),
  ),
  ...(definition.auth ?? []).flatMap((method) =>
    method.type === "apiKey"
      ? duplicateProblems(
          `auth.${method.id}.fields`,
          method.fields.map((field) => field.name),
        )
      : [],
  ),
  ...duplicateProblems(
    "healthChecks",
    (definition.healthChecks ?? []).map((check) => check.name),
  ),
];

const healthCheckProblems = (
  definition: ProjectConnectorDefinition,
): string[] =>
  (definition.healthChecks ?? []).flatMap(({ name, ...check }) => {
    const parsed = projectConnectorHealthCheckSchema.safeParse(check);
    return parsed.success
      ? []
      : issueProblems(parsed.error, ["healthChecks", name]);
  });

/**
 * The definition in `json` when it is a valid project connector, or its
 * problems: a `githubApp` sign-in method (`PROJECT_CONNECTOR_AUTH_UNSUPPORTED`,
 * checked first), a shape that doesn't parse, a catalog connector's id
 * (`CONNECTOR_ID_RESERVED`), a key listed twice, an invalid health check, or
 * anything `connectorConfigProblems` finds.
 */
export const parseProjectConnectorDefinition = (
  json: object,
): ParseProjectConnectorResult => {
  const unsupported = unsupportedAuthProblems(json);
  if (unsupported.length > 0) {
    return {
      success: false,
      code: "PROJECT_CONNECTOR_AUTH_UNSUPPORTED",
      problems: unsupported,
    };
  }
  const parsed = projectConnectorDefinitionSchema.safeParse(json);
  if (!parsed.success) {
    return {
      success: false,
      code: "PROJECT_CONNECTOR_INVALID",
      problems: issueProblems(parsed.error),
    };
  }
  const definition = parsed.data as ProjectConnectorDefinition;
  if (currentCatalogConnectorId(definition.id) !== null) {
    return {
      success: false,
      code: "CONNECTOR_ID_RESERVED",
      problems: [`id "${definition.id}" is a catalog connector's id`],
    };
  }
  const duplicates = duplicateKeyProblems(definition);
  if (duplicates.length > 0) {
    return {
      success: false,
      code: "PROJECT_CONNECTOR_INVALID",
      problems: duplicates,
    };
  }
  const config = projectConnectorConfig(definition);
  const problems = [
    ...healthCheckProblems(definition),
    ...connectorConfigProblems({
      ...config,
      ...(config.backend === undefined
        ? {}
        : {
            backend: reviveConnectorBackend(structuredClone(config.backend)),
          }),
    }),
  ];
  if (problems.length > 0) {
    return { success: false, code: "PROJECT_CONNECTOR_INVALID", problems };
  }
  return { success: true, definition };
};
