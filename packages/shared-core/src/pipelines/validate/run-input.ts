/**
 * Checks a run's resolved input against its pipeline's `inputSchema`, with
 * the rules args follow: none missing, no extras unless the schema allows
 * them, and every value fits. No `inputSchema` means the pipeline takes no
 * input, so any key is an extra.
 */
import type {
  JsonSchema,
  JsonValue,
} from "@scarn/sdk/contracts/pipeline-document";
import { acceptsExtras, requiredNames } from "./check-args";
import { propertyNames, rooted, schemaAtPath } from "./json-schema";
import { describeSchema, valueMatches } from "./schema-relations";

export interface RunInputProblem {
  /** The top-level input key at fault. */
  name: string;
  message: string;
}

const NO_INPUT: JsonSchema = {
  type: "object",
  properties: {},
  additionalProperties: false,
};

export function validateRunInput(
  input: Readonly<Record<string, JsonValue>>,
  inputSchema: JsonSchema | undefined,
): RunInputProblem[] {
  const schema = rooted(inputSchema ?? NO_INPUT);
  const declared = propertyNames(schema);
  const extrasAllowed = acceptsExtras(schema);
  const problems: RunInputProblem[] = [];
  for (const [name, value] of Object.entries(input)) {
    if (!declared.includes(name) && !extrasAllowed) {
      problems.push({
        name,
        message:
          declared.length > 0
            ? `The pipeline has no input "${name}"; its inputs are ${declared.map((option) => `"${option}"`).join(", ")}`
            : `The pipeline takes no input; remove "${name}"`,
      });
      continue;
    }
    const expected = schemaAtPath(schema, [name]) ?? rooted(true);
    if (!valueMatches(value, expected)) {
      problems.push({
        name,
        message: `${JSON.stringify(value)} doesn't fit input "${name}" (${describeSchema(expected)})`,
      });
    }
  }
  for (const name of requiredNames(schema)) {
    if (!Object.hasOwn(input, name)) {
      const expected = schemaAtPath(schema, [name]) ?? rooted(true);
      problems.push({
        name,
        message: `Missing input "${name}" (${describeSchema(expected)})`,
      });
    }
  }
  return problems;
}
