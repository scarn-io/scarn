import { describe, expect } from "bun:test";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  CURRENT_MACHINE_SCHEMA_VERSION,
  readStoredMachineProviders,
} from "@/machines/machine/contracts/machine-providers-stored";
import { machineProvidersInputSchema } from "@/machines/machine/contracts/machine-contracts";
import { readMachineRow } from "@/machines/machine/infra/drizzle-machine-repo";
import { concurrentTest } from "tests/utils";
import v1Fixture from "../fixtures/v1.json";

const machineRow = (fixture: {
  schemaVersion: number;
  providersJson: unknown;
}) => ({
  userId: createUuidV7(),
  machineId: "m-0f3c9a",
  name: "dev-laptop",
  cliVersion: "1.4.0",
  providersJson: fixture.providersJson,
  schemaVersion: fixture.schemaVersion,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  updatedAt: new Date("2026-12-01T00:00:00.000Z"),
});

describe("machine stored providers read", () => {
  concurrentTest("the current version is 1", () => {
    expect(CURRENT_MACHINE_SCHEMA_VERSION).toBe(1);
  });

  concurrentTest("reads the v1 fixture as stored", () => {
    const read = readStoredMachineProviders(v1Fixture.schemaVersion, v1Fixture);
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual({
      ids: ["anthropic", "openai"],
      defaultModel: "anthropic/claude-sonnet-4-5",
    });
  });

  concurrentTest("reads the v1 fixture through the row mapper", () => {
    const row = machineRow(v1Fixture);
    const read = readMachineRow(row);
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual({
      userId: row.userId,
      machineId: "m-0f3c9a",
      name: "dev-laptop",
      cliVersion: "1.4.0",
      providers: v1Fixture.providersJson,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    });
  });

  concurrentTest(
    "does not reapply write rules (id format, list length, model format)",
    () => {
      const providersJson = {
        ids: Array.from({ length: 40 }, () => "Not A Provider Id"),
        defaultModel: "a model with spaces",
      };
      expect(
        machineProvidersInputSchema.safeParse(providersJson).success,
      ).toBe(false);

      const read = readStoredMachineProviders(1, { providersJson });
      if (!read.success) throw new Error(read.reason);
      expect(read.value).toEqual(providersJson);
    },
  );

  concurrentTest("strips unknown keys instead of rejecting them", () => {
    const read = readStoredMachineProviders(1, {
      providersJson: { ...v1Fixture.providersJson, extra: true },
    });
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual(v1Fixture.providersJson);
  });

  concurrentTest("an unknown schema version is unreadable", () => {
    const read = readStoredMachineProviders(99, v1Fixture);
    expect(read.success).toBe(false);
    if (!read.success) expect(read.reason).toContain("99");
  });

  concurrentTest("a broken document is unreadable", () => {
    const read = readMachineRow(
      machineRow({ schemaVersion: 1, providersJson: { ids: "anthropic" } }),
    );
    expect(read.success).toBe(false);
    if (!read.success) expect(read.reason).toContain("ids");
  });
});
