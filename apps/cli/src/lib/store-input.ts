import { z } from "zod";
import { CliError } from "./cli-error";
import type { BodySources } from "./read-body";

/**
 * Where `scarn store set` and `store apply` read their JSON from, and the
 * checks it passes before any request is sent. The server validates keys,
 * versions and values; these only reject what isn't JSON or isn't the
 * `{ set, delete }` shape.
 */

/** yargs parses a bare `-` positional as `""`, so both mean stdin. */
export const meansStdin = (
  source: string | undefined,
): source is undefined | "" | "-" =>
  source === undefined || source === "" || source === "-";

export async function readJsonSource(
  source: string | undefined,
  input: BodySources,
): Promise<{ text: string; from: string }> {
  if (meansStdin(source)) {
    return { text: await input.readStdin(), from: "stdin" };
  }
  try {
    return { text: await input.readFile(source), from: source };
  } catch (error) {
    throw new CliError(
      "body_unreadable",
      `Could not read ${source}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

const jsonValueSchema = z.json();

export type JsonValue = z.infer<typeof jsonValueSchema>;

export function parseJson(text: string, from: string): JsonValue {
  if (text.trim() === "") {
    throw new CliError("invalid_usage", `No JSON given on ${from}.`);
  }
  try {
    return jsonValueSchema.parse(JSON.parse(text));
  } catch (error) {
    throw new CliError(
      "invalid_usage",
      `${from} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}

const writesDocumentSchema = z.strictObject({
  set: z
    .record(
      z.string(),
      z.object({
        value: jsonValueSchema,
        ifVersion: z.number().optional(),
        ttlSeconds: z.number().optional(),
      }),
    )
    .optional(),
  delete: z
    .record(z.string(), z.object({ ifVersion: z.number().optional() }))
    .optional(),
});

export type StoreWritesDocument = z.infer<typeof writesDocumentSchema>;

/** The `{ set, delete }` document `store apply` sends. */
export function parseWritesDocument(
  text: string,
  from: string,
): StoreWritesDocument {
  const result = writesDocumentSchema.safeParse(parseJson(text, from));
  if (!result.success) {
    throw new CliError(
      "invalid_usage",
      `${from} must be a JSON object of the form { "set": { key: { "value": … } }, "delete": { key: {} } } (${z.prettifyError(result.error).replaceAll("\n", " ")}).`,
    );
  }
  return result.data;
}
