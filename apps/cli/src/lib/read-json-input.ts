import { CliError } from "./cli-error";
import { realBodySources, type BodySources } from "./read-body";

/**
 * `--input` for commands that start something with a JSON input: inline JSON,
 * or `@path` for a file's contents. The value must be a JSON object.
 */
export async function readJsonInput(
  value: string,
  sources: BodySources = realBodySources,
): Promise<Record<string, unknown>> {
  const text = value.startsWith("@")
    ? await readInputFile(value.slice(1), sources)
    : value;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new CliError(
      "invalid_usage",
      `--input is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new CliError("invalid_usage", "--input must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

async function readInputFile(
  path: string,
  sources: BodySources,
): Promise<string> {
  try {
    return await sources.readFile(path);
  } catch (error) {
    throw new CliError(
      "body_unreadable",
      `Could not read --input file ${path}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
}
