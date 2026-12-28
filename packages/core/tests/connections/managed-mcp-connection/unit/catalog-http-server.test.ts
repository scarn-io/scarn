import { describe, expect } from "bun:test";
import { healthchecksConnector } from "@scarn/sdk/connectors";
import { servedHttpServerOf } from "@/connections/managed-mcp-connection/application/catalog-http-server";
import type { ManagedHttpConnectionServer } from "@/connections/managed-mcp-connection/domain/managed-connection-server";
import { concurrentTest } from "tests/utils";

const STORED: ManagedHttpConnectionServer = {
  kind: "http",
  resource: "https://healthchecks.io/api/v3",
  definition: {
    baseUrl: "https://healthchecks.io/api/v3",
    operations: [
      {
        name: "retired_operation",
        description: "An operation the catalog has since dropped",
        method: "GET",
        path: "/retired",
      },
    ],
    requestTool: false,
    readOnly: false,
  },
};

describe("servedHttpServerOf", () => {
  concurrentTest(
    "serves a catalog connection with the catalog's current operations, keeping its own switches",
    () => {
      const served = servedHttpServerOf("healthchecks", STORED);

      expect(served).toEqual({
        ...STORED,
        definition: {
          ...STORED.definition,
          operations:
            healthchecksConnector.backend.type === "http-api"
              ? healthchecksConnector.backend.operations
              : [],
        },
      });
    },
  );

  concurrentTest(
    "leaves a custom connection, or one whose connector isn't HTTP or is gone, as stored",
    () => {
      for (const preset of [null, "datadog", "no-such-connector"]) {
        expect(servedHttpServerOf(preset, STORED)).toBe(STORED);
      }
    },
  );
});
