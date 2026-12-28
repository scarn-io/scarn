/**
 * Reads a project connector definition that arrived as JSON (plan decisions
 * 12–14), for the server side of push. The Zod schema checks only the shape
 * `connectorConfigProblems` needs to run; that function then applies every
 * rule `defineConnector` applies to the definition in its record shape
 * (`projectConnectorConfig`), after the backend's `Env.*` values are
 * revived. Backend fields are kept as sent, so its own checks see them. A
 * key listed twice in one list (an option, a choice, a method, a field or a
 * check) is a problem.
 */
import { z } from "zod";
import { isCatalogConnectorIdName } from "./catalog-ids";
import { reviveConnectorBackend } from "./backend";
import { connectorConfigProblems } from "./connector-config-problems";
import {
  projectConnectorConfig,
  type ProjectConnectorDefinition,
} from "./project-connector-definition";

const envValueSchema = z.union([
  z.string(),
  z.looseObject({ kind: z.string() }),
]);
const envValuesSchema = z.record(z.string(), envValueSchema);

const backendSchema = z.discriminatedUnion("type", [
  z.looseObject({
    type: z.literal("mcp-remote"),
    url: z.string(),
    headers: envValuesSchema.optional(),
  }),
  z.looseObject({
    type: z.literal("mcp-local"),
    command: z.array(z.string()),
    environment: envValuesSchema.optional(),
  }),
  z.looseObject({ type: z.literal("mcp-ref"), name: z.string() }),
  z.looseObject({
    type: z.literal("http-api"),
    baseUrl: z.string(),
    operations: z.array(
      z.looseObject({
        name: z.string(),
        description: z.string(),
        method: z.string(),
        path: z.string(),
      }),
    ),
  }),
]);

const signInMethodSchema = z.discriminatedUnion("type", [
  z.object({
    id: z.string(),
    type: z.literal("oauth"),
    label: z.string().optional(),
    scopes: z.array(z.string()).optional(),
    client: z
      .object({ id: z.string(), redirectUri: z.string().optional() })
      .optional(),
  }),
  z.object({
    id: z.string(),
    type: z.literal("apiKey"),
    label: z.string(),
    fields: z.array(
      z.object({ name: z.string(), label: z.string(), env: z.string() }),
    ),
    headers: z.record(z.string(), z.string()),
  }),
]);

/** The JSON shape of a `ProjectConnectorDefinition`; unknown top-level keys are dropped. */
export const projectConnectorDefinitionSchema = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  options: z.array(
    z.object({
      name: z.string(),
      label: z.string(),
      env: z.string().optional(),
      default: z.string(),
      choices: z.array(z.object({ value: z.string(), label: z.string() })),
    }),
  ),
  backend: backendSchema.optional(),
  auth: z.array(signInMethodSchema).optional(),
  healthChecks: z.array(z.looseObject({ name: z.string() })).optional(),
});

export type ParseProjectConnectorResult =
  | { readonly success: true; readonly definition: ProjectConnectorDefinition }
  | {
      readonly success: false;
      /** Why the id can't be used: it is a catalog connector's. */
      readonly reserved: boolean;
      readonly problems: readonly string[];
    };

function issueProblems(error: z.ZodError): string[] {
  return error.issues.map((issue) =>
    issue.path.length > 0
      ? `${issue.path.map(String).join(".")}: ${issue.message}`
      : issue.message,
  );
}

function duplicateProblems(at: string, keys: readonly string[]): string[] {
  const seen = new Set<string>();
  const problems: string[] = [];
  for (const key of keys) {
    if (seen.has(key)) problems.push(`${at}: "${key}" is listed twice`);
    seen.add(key);
  }
  return problems;
}

function duplicateKeyProblems(
  definition: ProjectConnectorDefinition,
): string[] {
  return [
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
}

/**
 * The definition in `json` when it is a valid project connector, or its
 * problems: a shape that doesn't parse, a catalog connector's id
 * (`reserved`), a key listed twice, or anything `connectorConfigProblems`
 * finds.
 */
export function parseProjectConnectorDefinition(
  json: object,
): ParseProjectConnectorResult {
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
  const problems = connectorConfigProblems({
    ...config,
    ...(config.backend === undefined
      ? {}
      : { backend: reviveConnectorBackend(structuredClone(config.backend)) }),
  });
  if (problems.length > 0) {
    return { success: false, reserved: false, problems };
  }
  return { success: true, definition };
}
