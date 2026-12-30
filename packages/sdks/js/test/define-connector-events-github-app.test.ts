/**
 * Connector `events` (typed literals on the handle, usable in `onEvent`) and
 * the `githubApp` sign-in method, which signs in only an `Http.api` backend
 * on `https://api.github.com`, as the connector's only method.
 */
import { describe, expect, expectTypeOf, test } from "bun:test";
import type { Placeholder } from "@scarn/sdk/pipelines";
import { defineAutomation, onEvent, skip } from "@scarn/sdk/automations";
import {
  Auth,
  connectorConfigProblems,
  defineConnector,
  Http,
  Mcp,
  serializeProjectConnector,
  type ConnectorAuth,
  type ConnectorBackend,
  type ConnectorEvents,
} from "../src/connectors";
import { AuthoringError } from "../src/pipelines/errors";
import { ACME_BILLING_OPERATIONS } from "./fixtures/http-connector";

const GITHUB_API = Http.api({
  baseUrl: "https://api.github.com",
  operations: ACME_BILLING_OPERATIONS,
});

const githubAppAuth = { app: Auth.githubApp() };

const base = {
  id: "gh",
  label: "GitHub",
  description: "GitHub's REST API as the App.",
};

const problems = (
  backend: ConnectorBackend | undefined,
  auth: ConnectorAuth | undefined,
  events?: ConnectorEvents,
) =>
  connectorConfigProblems({
    ...base,
    ...(backend === undefined ? {} : { backend }),
    ...(auth === undefined ? {} : { auth }),
    ...(events === undefined ? {} : { events }),
  });

function invalidCode(define: () => unknown): string | undefined {
  try {
    define();
  } catch (error) {
    return error instanceof AuthoringError ? error.code : undefined;
  }
  return undefined;
}

describe("defineConnector — events", () => {
  const connector = defineConnector({
    ...base,
    backend: GITHUB_API,
    auth: githubAppAuth,
    events: {
      issues: "integrations.github.issues",
      check_suite: "integrations.github.check_suite",
    },
  });

  test("freezes events onto the handle and keeps each literal type", () => {
    expect(connector.events).toEqual({
      issues: "integrations.github.issues",
      check_suite: "integrations.github.check_suite",
    });
    expect(Object.isFrozen(connector.events)).toBe(true);
    expectTypeOf(
      connector.events.check_suite,
    ).toEqualTypeOf<"integrations.github.check_suite">();
    expectTypeOf(
      connector.disableAllChecks().events.issues,
    ).toEqualTypeOf<"integrations.github.issues">();
  });

  test("an event literal types onEvent's r like the string form", () => {
    const rule = onEvent({
      key: "opened",
      event: connector.events.issues,
      to: (r) => {
        expectTypeOf(r.event.payload.issue.number).toEqualTypeOf<
          Placeholder<number>
        >();
        return skip;
      },
    });
    expect(
      defineAutomation({ key: "welcome", scope: "project", rules: [rule] })
        .document.rules[0]?.event,
    ).toBe("integrations.github.issues");
  });

  test("a connector without events has none", () => {
    const plain = defineConnector({ ...base, backend: GITHUB_API });
    expect(plain.events).toBeUndefined();
    expectTypeOf(plain.events).toEqualTypeOf<undefined>();
  });

  test("an unknown event name is CONNECTOR_INVALID", () => {
    const events = {
      issues: "integrations.github.issuez",
    } as unknown as ConnectorEvents;
    expect(problems(GITHUB_API, undefined, events)).toEqual([
      'events.issues: "integrations.github.issuez" is not an automation event',
    ]);
    expect(
      invalidCode(() =>
        defineConnector({ ...base, backend: GITHUB_API, events }),
      ),
    ).toBe("CONNECTOR_INVALID");
  });
});

describe("Auth.githubApp", () => {
  test("returns a plain githubApp method", () => {
    expect(Auth.githubApp()).toEqual({ type: "githubApp" });
    expect(Auth.githubApp({ label: "GitHub App" })).toEqual({
      type: "githubApp",
      label: "GitHub App",
    });
  });

  test("signs in an Http.api backend on https://api.github.com", () => {
    expect(problems(GITHUB_API, githubAppAuth)).toEqual([]);
    expect(
      problems(
        Http.api({
          baseUrl: "https://api.github.com/",
          operations: ACME_BILLING_OPERATIONS,
        }),
        githubAppAuth,
      ),
    ).toEqual([]);
  });

  test("refuses an Mcp.remote backend", () => {
    expect(
      problems(Mcp.remote("https://api.githubcopilot.com/mcp/"), githubAppAuth),
    ).toEqual([
      "auth.app: githubApp signs in only an Http.api backend on https://api.github.com",
    ]);
    expect(
      invalidCode(() =>
        defineConnector({
          ...base,
          backend: Mcp.remote("https://api.githubcopilot.com/mcp/"),
          auth: githubAppAuth,
        }),
      ),
    ).toBe("CONNECTOR_INVALID");
  });

  test("refuses an Http.api backend on another origin", () => {
    for (const baseUrl of [
      "https://api.github.com.evil.test",
      "https://uploads.github.com",
      "https://{region}.acme-billing.test/v1",
    ]) {
      const backend = Http.api({
        baseUrl,
        operations: ACME_BILLING_OPERATIONS,
      });
      expect(
        invalidCode(() =>
          defineConnector({
            ...base,
            options: {
              region: { label: "Region", default: "us", choices: { us: "US" } },
            },
            backend,
            auth: githubAppAuth,
          }),
        ),
      ).toBe("CONNECTOR_INVALID");
    }
    expect(
      problems(
        Http.api({
          baseUrl: "https://uploads.github.com",
          operations: ACME_BILLING_OPERATIONS,
        }),
        githubAppAuth,
      ),
    ).toEqual([
      'auth.app: githubApp signs in only https://api.github.com, not "https://uploads.github.com"',
    ]);
  });

  test("refuses a library connector", () => {
    expect(
      invalidCode(() => defineConnector({ ...base, auth: githubAppAuth })),
    ).toBe("CONNECTOR_INVALID");
  });

  test("refuses another method alongside it", () => {
    const auth = {
      app: Auth.githubApp(),
      token: Auth.apiKey({
        label: "Token",
        fields: { token: { label: "Token", env: "GH_TOKEN" } },
        headers: { "X-Token": "{token}" },
      }),
    };
    expect(problems(GITHUB_API, auth)).toEqual([
      "auth.app: githubApp must be the only sign-in method",
    ]);
    expect(
      invalidCode(() =>
        defineConnector({ ...base, backend: GITHUB_API, auth }),
      ),
    ).toBe("CONNECTOR_INVALID");
  });

  test("a project connector with githubApp serializes, for the server to refuse", () => {
    const connector = defineConnector({
      ...base,
      backend: GITHUB_API,
      auth: githubAppAuth,
    });
    expect(serializeProjectConnector(connector).auth).toEqual([
      { id: "app", type: "githubApp" },
    ]);
  });
});
