import { describe, expect } from "bun:test";
import type { AnyJsonValue } from "@/common/contracts/json";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  CURRENT_LIBRARY_PICK_SCHEMA_VERSION,
  readStoredLibraryPickOptions,
} from "@/pipeline-definitions/builder/contracts/library-pick-options-stored";
import {
  libraryPickFromRow,
  readLibraryPickRow,
} from "@/pipeline-definitions/builder/infra/drizzle-builder-library-pick-repo";
import { concurrentTest } from "tests/utils";
import v1Fixture from "../fixtures/v1-library-pick.json";

type Fixture = { schemaVersion: number; optionsJson: AnyJsonValue };

const fixture = v1Fixture as Fixture;

const pickRow = (overrides: Partial<Fixture> = {}) => ({
  id: createUuidV7(),
  builderSessionId: createUuidV7(),
  builderDraftId: createUuidV7(),
  entryRef: "scarn/bug-repro",
  resolvedVersion: "1.2.3",
  optionsJson: overrides.optionsJson ?? fixture.optionsJson,
  schemaVersion: overrides.schemaVersion ?? fixture.schemaVersion,
  baseKey: "bug-repro",
  buildHash: "0".repeat(64),
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
});

describe("library pick options stored read", () => {
  concurrentTest("the current version is 1", () => {
    expect(CURRENT_LIBRARY_PICK_SCHEMA_VERSION).toBe(1);
  });

  concurrentTest("reads the v1 fixture", () => {
    const read = readStoredLibraryPickOptions(fixture.schemaVersion, fixture);
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual({ options: fixture.optionsJson });
  });

  concurrentTest("a row goes through the row mapper", () => {
    const pick = libraryPickFromRow(pickRow());
    expect(pick.options).toEqual(fixture.optionsJson);
    expect(pick.entryRef).toBe("scarn/bug-repro");
    expect(pick.baseKey).toBe("bug-repro");
  });

  concurrentTest(
    "options an entry's schema would now reject still read",
    () => {
      const read = readStoredLibraryPickOptions(1, {
        optionsJson: { removedOption: true, label: 42 },
      });
      expect(read.success).toBe(true);
    },
  );

  concurrentTest("an unknown schema version is unreadable, with a reason", () => {
    const read = readLibraryPickRow(pickRow({ schemaVersion: 99 }));
    if (read.success) throw new Error("expected unreadable");
    expect(read.reason).toContain("unknown schema_version 99");
    expect(() => libraryPickFromRow(pickRow({ schemaVersion: 99 }))).toThrow(
      "is unreadable",
    );
  });
});
