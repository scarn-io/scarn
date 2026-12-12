import { describe, expect, test } from "bun:test";
import {
  optionFields,
  optionValues,
  toOptions,
} from "./options-form-model";

const schema = {
  type: "object",
  properties: {
    site: { type: "string", title: "Jira site", description: "Its URL" },
    dryRun: { type: "boolean" },
    days: { type: "integer" },
    mode: { type: "string", enum: ["fast", "slow"] },
    labels: { type: "array", items: { type: "string" } },
  },
  required: ["site", "labels"],
};

describe("optionFields", () => {
  test("turns each property into a field by its type", () => {
    expect(optionFields(schema)).toEqual([
      {
        name: "site",
        label: "Jira site",
        description: "Its URL",
        required: true,
        kind: "text",
        choices: [],
      },
      {
        name: "dryRun",
        label: "dryRun",
        description: null,
        required: false,
        kind: "boolean",
        choices: [],
      },
      {
        name: "days",
        label: "days",
        description: null,
        required: false,
        kind: "number",
        choices: [],
      },
      {
        name: "mode",
        label: "mode",
        description: null,
        required: false,
        kind: "select",
        choices: ["fast", "slow"],
      },
      {
        name: "labels",
        label: "labels",
        description: null,
        required: true,
        kind: "json",
        choices: [],
      },
    ]);
  });

  test("a schema without properties has no fields", () => {
    expect(optionFields({ type: "object" })).toEqual([]);
    expect(optionFields({ type: "object", properties: {} })).toEqual([]);
  });
});

describe("optionValues and toOptions", () => {
  const fields = optionFields(schema);

  test("prefill from the picked options and round-trip", () => {
    const options = {
      site: "acme.atlassian.net",
      dryRun: true,
      days: 30,
      mode: "slow",
      labels: ["bug"],
    };
    const values = optionValues(fields, options);
    expect(values).toEqual({
      site: "acme.atlassian.net",
      dryRun: true,
      days: "30",
      mode: "slow",
      labels: '[\n  "bug"\n]',
    });
    expect(toOptions(fields, values)).toEqual({ ok: true, options });
  });

  test("leaves out empty optional fields", () => {
    const values = optionValues(fields, { site: "a", labels: [] });
    expect(toOptions(fields, values)).toEqual({
      ok: true,
      options: { site: "a", dryRun: false, labels: [] },
    });
  });

  test("an empty required field, a bad number or bad JSON is an error", () => {
    expect(
      toOptions(fields, {
        site: " ",
        dryRun: false,
        days: "many",
        mode: "",
        labels: "[",
      }),
    ).toEqual({
      ok: false,
      errors: { site: "Required", days: "Enter a number", labels: "Enter valid JSON" },
    });
  });
});
