import { describe, expect } from "bun:test";
import { readStoredStoreEntryValue } from "@/store/store-entry/contracts/store-entry-value-stored";
import { concurrentTest } from "tests/utils";
import valueFixtures from "../fixtures/values.json";

describe("project_store_entries.value_json stored reader", () => {
  for (const fixture of valueFixtures) {
    concurrentTest(`reads the ${fixture.name} fixture`, () => {
      expect(readStoredStoreEntryValue(fixture.value) as unknown).toEqual({
        success: true,
        value: fixture.value,
      });
    });
  }

  concurrentTest("reports a non-JSON value as unreadable", () => {
    expect(readStoredStoreEntryValue(undefined).success).toBe(false);
  });
});
