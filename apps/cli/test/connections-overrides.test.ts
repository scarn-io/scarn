import { describe, expect, test } from "bun:test";
import {
  hasMachineOverrides,
  machineOverrideReport,
} from "../src/lib/connections-overrides";

/**
 * `scarn connections overrides`: the connectors this machine's `.scarn/.env`
 * overrides, with variable names and option choices but never a key value.
 */

const TOKEN = "dd-token-not-real";

describe("machineOverrideReport", () => {
  test("names Datadog's token method and its variable, never the value", () => {
    const lines = machineOverrideReport({ DD_ACCESS_TOKEN: TOKEN }, undefined);

    expect(lines).toEqual([
      "datadog (Datadog): method token, reads DD_ACCESS_TOKEN",
      "  site: datadoghq.com (default)",
    ]);
    expect(lines.join("\n")).not.toContain(TOKEN);
  });

  test("an option read from .scarn/.env says so", () => {
    const lines = machineOverrideReport(
      { DD_API_KEY: "a", DD_APPLICATION_KEY: "b", DD_SITE: "datadoghq.eu" },
      undefined,
    );

    expect(lines).toEqual([
      "datadog (Datadog): method keys, reads DD_API_KEY, DD_APPLICATION_KEY",
      "  site: datadoghq.eu (from DD_SITE)",
    ]);
  });

  test("an option falls back to the project connection's choice and shows the project count", () => {
    const lines = machineOverrideReport(
      { DD_ACCESS_TOKEN: TOKEN },
      new Map([
        [
          "datadog",
          {
            connectionChoices: { site: "us5.datadoghq.com" },
            machineOverrides: 2,
          },
        ],
      ]),
    );

    expect(lines).toEqual([
      "datadog (Datadog): method token, reads DD_ACCESS_TOKEN",
      "  site: us5.datadoghq.com (from the project's connection)",
      "  2 machines in this project use their own key for datadog.",
    ]);
  });

  test("an option variable naming no choice says runs fail", () => {
    const lines = machineOverrideReport(
      { DD_ACCESS_TOKEN: TOKEN, DD_SITE: "nowhere.example" },
      undefined,
    );

    expect(lines[1]).toBe(
      "  site: DD_SITE is not one of the option's choices, so runs using datadog fail.",
    );
    expect(lines.join("\n")).not.toContain("nowhere.example");
  });

  test("says so when nothing is overridden", () => {
    expect(hasMachineOverrides({ DD_API_KEY: "a" })).toBe(false);
    expect(machineOverrideReport({ DD_API_KEY: "a" }, undefined)).toEqual([
      "This machine uses no key of its own: no connector's key variables are all set in .scarn/.env.",
    ]);
  });
});
