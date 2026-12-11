/**
 * Checks a run's resolved output (a succeed node's args) against its
 * pipeline's `outputSchema`, with the rules args follow: none missing, no
 * extras unless the schema allows them, and every value fits.
 */
import type {
  JsonSchema,
  JsonValue,
} from "@scarn/sdk/contracts/pipeline-document";
import { acceptsExtras, requiredNames } from "./check-args";
import { propertyNames, rooted, schemaAtPath } from "./json-schema";
import { describeSchema, valueMatches } from "./schema-relations";

export interface RunOutputProblem {
  /** The top-level output field at fault. */
  name: string;
  message: string;
}

export function validateRunOutput(
  output: Readonly<Record<string, JsonValue>>,
  outputSchema: JsonSchema,
): RunOutputProblem[] {
  const schema = rooted(outputSchema);
  const declared = propertyNames(schema);
  const extrasAllowed = acceptsExtras(schema);
  const problems: RunOutputProblem[] = [];
  for (const [name, value] of Object.entries(output)) {
    if (!declared.includes(name) && !extrasAllowed) {
      problems.push({
        name,
        message: `The output has no field "${name}"`,
      });
      continue;
    }
    const expected = schemaAtPath(schema, [name]) ?? rooted(true);
    if (!valueMatches(value, expected)) {
      problems.push({
        name,
        message: `${JSON.stringify(value)} doesn't fit output field "${name}" (${describeSchema(expected)})`,
      });
    }
  }
  for (const name of requiredNames(schema)) {
    if (!Object.hasOwn(output, name)) {
      const expected = schemaAtPath(schema, [name]) ?? rooted(true);
      problems.push({
        name,
        message: `Missing output field "${name}" (${describeSchema(expected)})`,
      });
    }
  }
  return problems;
}
