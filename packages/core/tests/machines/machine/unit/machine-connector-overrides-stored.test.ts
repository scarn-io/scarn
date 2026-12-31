import { describe, expect, test } from "bun:test";
import { machineConnectorOverridesInputSchema } from "@/machines/machine/contracts/machine-contracts";
import { readStoredMachineConnectorOverrides } from "@/machines/machine/contracts/machine-connector-overrides-stored";
import { countMachineOverrides } from "@/machines/machine/domain/machine";
import fixture from "../fixtures/connector-overrides/overrides.json";

describe("machine connector overrides stored read", () => {
  test("reads the fixture as stored", () => {
    const read = readStoredMachineConnectorOverrides(
      fixture.connectorOverridesJson,
    );
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual(fixture.connectorOverridesJson);
  });

  test("null (never reported) reads as no overrides", () => {
    const read = readStoredMachineConnectorOverrides(null);
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual([]);
  });

  test("does not reapply write rules, and strips unknown keys", () => {
    const stored = [
      { connectorId: "Not An Id", methodId: "keys", envNames: ["bad name"] },
    ];
    expect(machineConnectorOverridesInputSchema.safeParse(stored).success).toBe(
      false,
    );
    const read = readStoredMachineConnectorOverrides([
      { ...stored[0], extra: true },
    ]);
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual(stored);
  });

  test("a broken document is unreadable", () => {
    expect(
      readStoredMachineConnectorOverrides([{ connectorId: "datadog" }]).success,
    ).toBe(false);
  });
});

describe("countMachineOverrides", () => {
  test("counts each machine once per connector", () => {
    expect(
      countMachineOverrides([
        {
          connectorOverrides: [
            { connectorId: "datadog", methodId: "keys", envNames: [] },
            { connectorId: "datadog", methodId: "token", envNames: [] },
          ],
        },
        {
          connectorOverrides: [
            { connectorId: "datadog", methodId: "token", envNames: [] },
            { connectorId: "linear", methodId: "key", envNames: [] },
          ],
        },
        { connectorOverrides: [] },
      ]),
    ).toEqual({ datadog: 2, linear: 1 });
  });
});
