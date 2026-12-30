import { describe, expect } from "bun:test";
import {
  confidentialClientKeyOf,
  currentPresetKey,
  managedConnectionPresetFor,
  resolveManagedConnectionPreset,
} from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { concurrentTest } from "tests/utils";

describe("confidential client keys", () => {
  concurrentTest(
    "keys GitHub MCP's client as github, under its new and old ids",
    () => {
      expect(confidentialClientKeyOf("github-mcp")).toBe("github");
      expect(confidentialClientKeyOf("github")).toBe("github");
      expect(managedConnectionPresetFor("github-mcp")?.confidentialClient).toBe(
        "github",
      );
    },
  );

  concurrentTest("defaults to the preset's connector id", () => {
    expect(confidentialClientKeyOf("gitlab")).toBe("gitlab");
    expect(confidentialClientKeyOf("acme")).toBe("acme");
  });
});

describe("legacy preset keys", () => {
  concurrentTest("github names the github-mcp preset", () => {
    expect(currentPresetKey("github")).toBe("github-mcp");
    expect(currentPresetKey("notion")).toBe("notion");
    expect(currentPresetKey("acme")).toBe("acme");
  });

  concurrentTest(
    "an existing connection's preset is found under its old id",
    () => {
      expect(managedConnectionPresetFor("github")).toEqual(
        managedConnectionPresetFor("github-mcp"),
      );
    },
  );

  concurrentTest(
    "new connections can't be started from the old id",
    () => {
      expect(resolveManagedConnectionPreset("github-mcp").status).toBe("ok");
      expect(resolveManagedConnectionPreset("github").status).toBe("unknown");
    },
  );
});
