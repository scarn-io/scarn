import { describe, expect, test } from "bun:test";
import type { AnyJsonValue } from "@/common/contracts/json";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import {
  CURRENT_SETUP_SCHEMA_VERSION,
  readStoredSetupOptions,
} from "@/pipeline-definitions/setup/contracts/setup-options-stored";
import {
  readSetupRow,
  setupFromRow,
} from "@/pipeline-definitions/setup/infra/drizzle-setup-repo";
import v1LibraryFixture from "../fixtures/v1-library.json";
import v1CustomFixture from "../fixtures/v1-custom.json";

type Fixture = {
  schemaVersion: number;
  kind: "library" | "custom";
  optionsJson: AnyJsonValue;
};

const library = v1LibraryFixture as Fixture;
const custom = v1CustomFixture as Fixture;

const setupRow = (fixture: Fixture) => ({
  id: createUuidV7(),
  projectId: createUuidV7(),
  kind: fixture.kind,
  key: "jira-import",
  entryRef: "scarn/jira-import",
  versionSpec: fixture.kind === "library" ? "^1.2.0" : null,
  resolvedVersion: "1.2.3",
  optionsJson: fixture.optionsJson,
  schemaVersion: fixture.schemaVersion,
  conversationId: null,
  state: "active" as const,
  createdByUserId: createUuidV7(),
  archivedAt: null,
  createdAt: new Date("2026-12-01T00:00:00.000Z"),
  updatedAt: new Date("2026-12-01T00:00:00.000Z"),
});

describe("setup options stored read", () => {
  test("the current version is 1", () => {
    expect(CURRENT_SETUP_SCHEMA_VERSION).toBe(1);
  });

  test("reads the v1 library fixture", () => {
    const read = readStoredSetupOptions(library.schemaVersion, library);
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual({
      kind: "library",
      options: library.optionsJson,
    });
  });

  test("reads the v1 custom fixture, ignoring its options", () => {
    const read = readStoredSetupOptions(custom.schemaVersion, custom);
    if (!read.success) throw new Error(read.reason);
    expect(read.value).toEqual({ kind: "custom" });
  });

  test("a library row goes through the row mapper", () => {
    const setup = setupFromRow(setupRow(library));
    if (setup.kind !== "library") throw new Error("expected a library setup");
    expect(setup.options).toEqual(library.optionsJson);
    expect(setup.entryRef).toBe("scarn/jira-import");
    expect(setup.versionSpec).toBe("^1.2.0");
  });

  test("a custom row keeps what it was forked from", () => {
    const setup = setupFromRow(setupRow(custom));
    expect(setup.kind).toBe("custom");
    expect(setup.entryRef).toBe("scarn/jira-import");
  });

  test("options an entry's schema would now reject still read", () => {
    const read = readStoredSetupOptions(1, {
      kind: "library",
      optionsJson: { removedOption: true, site: 42 },
    });
    expect(read.success).toBe(true);
  });

  test("an unknown schema version is unreadable", () => {
    const read = readStoredSetupOptions(99, library);
    expect(read).toMatchObject({ success: false });
    if (read.success) throw new Error("expected unreadable");
    expect(read.reason).toContain("unknown schema_version 99");
  });

  test("an unknown kind is unreadable", () => {
    const read = readStoredSetupOptions(1, {
      kind: "forked",
      optionsJson: {},
    });
    expect(read.success).toBe(false);
  });

  test("a library row missing its entry fields is unreadable, with a reason", () => {
    const read = readSetupRow({ ...setupRow(library), versionSpec: null });
    expect(read).toMatchObject({ success: false });
    expect(() =>
      setupFromRow({ ...setupRow(library), versionSpec: null }),
    ).toThrow("is unreadable");
  });
});
