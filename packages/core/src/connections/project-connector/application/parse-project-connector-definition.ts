/**
 * Reads a project connector definition that arrived as JSON (plan decisions
 * 12–14), for push. `projectConnectorDefinitionSchema` checks the shape;
 * `connectorConfigProblems` then applies every rule `defineConnector`
 * applies to the definition in its record shape (`projectConnectorConfig`),
 * after the backend's `Env.*` values are revived, and each health check is
 * checked against the tool health-check format. A key listed twice in one
 * list (an option, a choice, a method, a field or a check) is a problem.
 */
import type { z } from "zod";
import { isCatalogConnectorIdName } from "@scarn/shared-core/connections";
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
      /** Why the id can't be used: it is a catalog connector's. */
      readonly reserved: boolean;
      readonly problems: readonly string[];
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
 * problems: a shape that doesn't parse, a catalog connector's id
 * (`reserved`), a key listed twice, an invalid health check, or anything
 * `connectorConfigProblems` finds.
 */
export const parseProjectConnectorDefinition = (
  json: object,
): ParseProjectConnectorResult => {
  const parsed = projectConnectorDefinitionSchema.safeParse(json);
  if (!parsed.success) {
    return {
      success: false,
      reserved: false,
      problems: issueProblems(parsed.error),
    };
  }
  const definition = parsed.data as ProjectConnectorDefinition;
  if (isCatalogConnectorIdName(definition.id)) {
    return {
      success: false,
      reserved: true,
      problems: [`id "${definition.id}" is a catalog connector's id`],
    };
  }
  const duplicates = duplicateKeyProblems(definition);
  if (duplicates.length > 0) {
    return { success: false, reserved: false, problems: duplicates };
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
    return { success: false, reserved: false, problems };
  }
  return { success: true, definition };
};
