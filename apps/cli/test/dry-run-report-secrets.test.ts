import { describe, expect, test } from "bun:test";
import type { WorkDryRunReport } from "@scarn/worker";
import { renderDryRunReport } from "../src/lib/dry-run-report";
import type { BaseReporter } from "../src/lib/reporter-types";

function createSpyReporter(calls: string[]): BaseReporter {
  return {
    start: () => {},
    finish: () => {},
    startActivity: () => ({
      update: () => {},
      succeed: () => {},
      fail: () => {},
    }),
    info: (m) => calls.push(`info:${m}`),
    success: (m) => calls.push(`success:${m}`),
    warn: (m) => calls.push(`warn:${m}`),
    error: (m) => calls.push(`error:${m}`),
  };
}

function baseReport(): WorkDryRunReport {
  return {
    ok: true,
    scope: { kind: "global-only" },
    workspacePath: null,
    runtimeContainerId: null,
    agentBaseUrl: null,
    kept: false,
    containerHealth: null,
    opencodeHealth: null,
    providerCredentials: { ok: true, detail: "resolved" },
    mcpServers: [],
    healthChecks: [],
    secrets: [],
  };
}

describe("renderDryRunReport secrets", () => {
  test("reports each secret's source without values", () => {
    const calls: string[] = [];
    renderDryRunReport(
      {
        ...baseReport(),
        secrets: [
          {
            name: "DD_API_KEY",
            secretName: "DD_KEY",
            source: "scarn",
            wouldBeWithheld: null,
          },
          {
            name: "TOKEN",
            secretName: "TOKEN",
            source: "worker",
            wouldBeWithheld: null,
          },
        ],
      },
      createSpyReporter(calls),
    );
    expect(calls).toContain(
      "info:Secret DD_API_KEY (DD_KEY): will request from Scarn",
    );
    expect(calls).toContain("info:Secret TOKEN: from .scarn/.env");
  });

  test("warns with the fix for each secret a real run would get withheld", () => {
    const calls: string[] = [];
    renderDryRunReport(
      {
        ...baseReport(),
        secrets: [
          {
            name: "NPM_TOKEN",
            secretName: "NPM_TOKEN",
            source: "scarn",
            wouldBeWithheld: "not_sendable",
          },
          {
            name: "DD_API_KEY",
            secretName: "DD_KEY",
            source: "scarn",
            wouldBeWithheld: "permission",
          },
          {
            name: "GH_TOKEN",
            secretName: "GH_TOKEN",
            source: "scarn",
            wouldBeWithheld: null,
          },
        ],
      },
      createSpyReporter(calls),
    );
    expect(calls.filter((line) => line.includes("Secret")))
      .toMatchInlineSnapshot(`
        [
          "warn:Secret NPM_TOKEN: not sent to workers; set NPM_TOKEN in .scarn/.env or turn on "Can be sent to workers" in Settings → Secrets",
          "warn:Secret DD_API_KEY (DD_KEY): your project role can't receive secret values; set DD_KEY in .scarn/.env or ask an admin",
          "info:Secret GH_TOKEN: will request from Scarn",
        ]
      `);
  });

  test("warns with the note when withholding could not be checked", () => {
    const calls: string[] = [];
    renderDryRunReport(
      {
        ...baseReport(),
        secretsNote: "Could not check which secrets Scarn would withhold (no).",
      },
      createSpyReporter(calls),
    );
    expect(calls).toContain(
      "warn:Secrets: Could not check which secrets Scarn would withhold (no).",
    );
  });
});
