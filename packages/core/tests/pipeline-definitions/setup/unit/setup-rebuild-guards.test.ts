import { describe, expect } from "bun:test";
import { z } from "zod";
import { createUuidV7 } from "@/common/contracts/uuid-v7";
import { parseStoredSetupOptions } from "@/pipeline-definitions/setup/application/setup-rebuild-guards";
import { isNewerSdkVersion } from "@/pipeline-definitions/setup/domain/sdk-version";
import { SetupOptionsStaleError } from "@/pipeline-definitions/setup/domain/setup-rebuild-errors";
import { defineLibraryEntry } from "@scarn/sdk/library";
import { concurrentTest } from "tests/utils";

const setup = { id: createUuidV7(), key: "imports", kind: "library" as const };

/** An entry whose next version made `token` required. */
const entry = defineLibraryEntry({
  publisher: "scarn",
  key: "stale-options",
  name: "Stale options",
  pitch: "A test entry.",
  descriptionMarkdown: "A test entry.",
  tags: [],
  defaultBaseKey: "stale-options",
  options: z.strictObject({ site: z.string(), token: z.string() }),
  exampleOptions: { site: "a", token: "b" },
  build: () => ({ steps: [] }),
});

describe("parseStoredSetupOptions", () => {
  concurrentTest("passes options that still fit the entry", () => {
    expect(
      parseStoredSetupOptions(setup, entry, { site: "a", token: "b" }, "2.0.0"),
    ).toEqual({ site: "a", token: "b" });
  });

  concurrentTest(
    "options that no longer fit are 422 SETUP_OPTIONS_STALE: reconfigure first",
    () => {
      let thrown: unknown;
      try {
        parseStoredSetupOptions(setup, entry, { site: "a" }, "2.0.0");
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(SetupOptionsStaleError);
      const stale = thrown as SetupOptionsStaleError;
      expect(stale.code).toBe("SETUP_OPTIONS_STALE");
      expect(stale.status).toBe(422);
      expect(stale.message).toContain("Reconfigure first");
      expect(stale.meta).toMatchObject({
        version: "2.0.0",
        issues: [{ path: "token" }],
      });
    },
  );
});

describe("isNewerSdkVersion", () => {
  concurrentTest("compares major, minor, patch and prereleases", () => {
    expect(isNewerSdkVersion("1.5.0", "1.4.2")).toBe(true);
    expect(isNewerSdkVersion("1.4.10", "1.4.2")).toBe(true);
    expect(isNewerSdkVersion("2.0.0", "1.99.99")).toBe(true);
    expect(isNewerSdkVersion("1.4.2", "1.4.2")).toBe(false);
    expect(isNewerSdkVersion("1.4.1", "1.4.2")).toBe(false);
    expect(isNewerSdkVersion("1.5.0", "1.5.0-beta.1")).toBe(true);
    expect(isNewerSdkVersion("1.5.0-beta.2", "1.5.0-beta.1")).toBe(true);
    expect(isNewerSdkVersion("1.5.0-beta.1", "1.5.0")).toBe(false);
    expect(isNewerSdkVersion("not-a-version", "1.0.0")).toBe(false);
  });
});
