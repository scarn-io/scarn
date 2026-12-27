import { describe, expect } from "bun:test";
import {
  managedConnectionDefinitionOf,
  type ManagedConnectionPreset,
} from "@/connections/managed-mcp-connection/application/managed-connection-preset";
import {
  MANAGED_CONNECTION_PRESETS,
  type ManagedConnectionPresetEntry,
} from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { isReservedAuthorizationParam } from "@/connections/managed-mcp-connection/infra/managed-oauth-authorization-url";
import { concurrentTest } from "tests/utils";

const preset: ManagedConnectionPreset = {
  label: "Example",
  resource: "https://mcp.example.com/mcp",
  issuerOrigin: "https://auth.example.com",
  clientRegistration: "confidential",
  requireIssParameter: false,
  revokeReplacedGrants: false,
};

describe("preset authorization parameters", () => {
  concurrentTest("no preset names a parameter the flow sets", () => {
    const entries = Object.entries(
      MANAGED_CONNECTION_PRESETS as Record<string, ManagedConnectionPresetEntry>,
    );
    for (const [key, entry] of entries) {
      const reserved = Object.keys(entry.authorizationParams ?? {}).filter(
        isReservedAuthorizationParam,
      );
      expect({ key, reserved }).toEqual({ key, reserved: [] });
    }
  });

  concurrentTest("the reserved check catches an override", () => {
    expect(isReservedAuthorizationParam("redirect_uri")).toBe(true);
    expect(isReservedAuthorizationParam("access_type")).toBe(false);
  });
});

describe("managedConnectionDefinitionOf", () => {
  concurrentTest("copies a preset's discovery onto the server", () => {
    const discovery = { endpointOrigins: ["https://oauth2.example.com"] };
    const definition = managedConnectionDefinitionOf(
      "example",
      { ...preset, discovery },
      "example",
    );
    expect(definition.server.discovery).toEqual(discovery);
    expect(definition.server.discovery).not.toBe(discovery);
  });

  concurrentTest("leaves discovery absent when the preset has none", () => {
    const definition = managedConnectionDefinitionOf(
      "example",
      preset,
      "example",
    );
    expect(Object.keys(definition.server)).not.toContain("discovery");
  });

  concurrentTest("doesn't copy authorization parameters onto the server", () => {
    const definition = managedConnectionDefinitionOf(
      "example",
      { ...preset, authorizationParams: { prompt: "consent" } },
      "example",
    );
    expect(Object.keys(definition.server)).not.toContain(
      "authorizationParams",
    );
  });
});
