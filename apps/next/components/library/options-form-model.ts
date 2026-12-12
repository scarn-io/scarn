/**
 * The library options form's model: a library entry's options JSON Schema
 * as form fields, and the form's values back as the options a pick posts.
 */
import type {
  AnyJsonObject,
  AnyJsonValue,
} from "@scarn/core/common/contracts/json";

export type OptionFieldKind = "text" | "number" | "boolean" | "select" | "json";

export type OptionField = {
  name: string;
  label: string;
  description: string | null;
  required: boolean;
  kind: OptionFieldKind;
  /** The choices of a `select`. */
  choices: string[];
};

/** What each field holds: a checkbox's boolean, else the text typed. */
export type OptionValues = Record<string, string | boolean>;

export type OptionsResult =
  | { ok: true; options: AnyJsonObject }
  | { ok: false; errors: Record<string, string> };

const isObject = (value: AnyJsonValue | undefined): value is AnyJsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function fieldKind(property: AnyJsonObject): {
  kind: OptionFieldKind;
  choices: string[];
} {
  const choices = property["enum"];
  if (
    Array.isArray(choices) &&
    choices.length > 0 &&
    choices.every((choice) => typeof choice === "string")
  ) {
    return { kind: "select", choices };
  }
  switch (property["type"]) {
    case "string":
      return { kind: "text", choices: [] };
    case "boolean":
      return { kind: "boolean", choices: [] };
    case "number":
    case "integer":
      return { kind: "number", choices: [] };
    default:
      return { kind: "json", choices: [] };
  }
}

/** The schema's `properties` as fields, in order; none when it has none. */
export function optionFields(schema: AnyJsonObject): OptionField[] {
  const properties = schema["properties"];
  if (!isObject(properties)) return [];
  const required = Array.isArray(schema["required"])
    ? schema["required"].filter((name) => typeof name === "string")
    : [];
  return Object.entries(properties).map(([name, value]) => {
    const property = isObject(value) ? value : {};
    const title = property["title"];
    const description = property["description"];
    return {
      name,
      label: typeof title === "string" ? title : name,
      description: typeof description === "string" ? description : null,
      required: required.includes(name),
      ...fieldKind(property),
    };
  });
}

/** The form's starting values, from the options the draft was picked with. */
export function optionValues(
  fields: OptionField[],
  options: AnyJsonValue,
): OptionValues {
  const current = isObject(options) ? options : {};
  const values: OptionValues = {};
  for (const field of fields) {
    const value = current[field.name];
    values[field.name] =
      field.kind === "boolean"
        ? value === true
        : value === undefined || value === null
          ? ""
          : field.kind === "json" || typeof value === "object"
            ? JSON.stringify(value, null, 2)
            : String(value);
  }
  return values;
}

function fieldValue(
  field: OptionField,
  raw: string,
): { value: AnyJsonValue } | { error: string } {
  if (field.kind === "number") {
    const number = Number(raw);
    return Number.isFinite(number)
      ? { value: number }
      : { error: "Enter a number" };
  }
  if (field.kind === "json") {
    try {
      return { value: JSON.parse(raw) as AnyJsonValue };
    } catch {
      return { error: "Enter valid JSON" };
    }
  }
  return { value: raw };
}

/**
 * The options the values make: an empty optional field is left out, an
 * empty required one is an error, and a number or JSON field must parse.
 */
export function toOptions(
  fields: OptionField[],
  values: OptionValues,
): OptionsResult {
  const options: AnyJsonObject = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = values[field.name];
    if (field.kind === "boolean") {
      options[field.name] = raw === true;
      continue;
    }
    const text = typeof raw === "string" ? raw.trim() : "";
    if (text === "") {
      if (field.required) errors[field.name] = "Required";
      continue;
    }
    const parsed = fieldValue(field, text);
    if ("error" in parsed) errors[field.name] = parsed.error;
    else options[field.name] = parsed.value;
  }
  return Object.keys(errors).length === 0
    ? { ok: true, options }
    : { ok: false, errors };
}
