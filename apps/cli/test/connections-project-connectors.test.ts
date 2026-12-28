import { describe, expect, test } from "bun:test";
import type { ConnectionsApi } from "../src/lib/connections-api";
import { resolveConnectTarget } from "../src/lib/connections-custom";
import {
  setKeyConnection,
  type KeyConnectionsApi,
} from "../src/lib/connections-key";
import {
  machineOverrideReport,
  projectOverrideInputs,
} from "../src/lib/connections-overrides";
import { connector, method } from "./connections-project-connector-fixtures";
import {
  fakeApi,
  PROJECT_ID,
  rejectionOf,
} from "./connections-loopback-support";
import { createReporterRecorder } from "./utils";

/**
 * `scarn connections` with project connectors (ADR 0041): `connect`,
 * `set-key`, `overrides` and `reconnect` take a connector the project's code
 * defines by its id, refuse an orphaned one, and `reconnect` shows what a
 * changed definition changes before approving it.
 */

const ACME = connector({
  options: [
    {
      name: "region",
      label: "Region",
      env: "ACME_REGION",
      default: "us",
      choices: { us: "US", eu: "EU" },
    },
  ],
});

const KEYED = connector({
  id: "keyed",
  label: "Keyed",
  auth: [
    method({
      id: "token",
      type: "apiKey",
      fields: [{ name: "token", label: "Token", env: "KEYED_TOKEN" }],
    }),
  ],
});

const GONE = connector({ id: "gone", label: "Gone", orphaned: true });

const CATALOG = connector({ id: "notion", source: "catalog", label: "Notion" });

const CONNECTORS = [CATALOG, ACME, KEYED, GONE];

function connectorsApi(): ConnectionsApi {
  const { api } = fakeApi();
  return { ...api, listConnectors: () => Promise.resolve(CONNECTORS) };
}

function connectInput(
  name: string,
  extra: { choices?: Record<string, string>; scopes?: string[] } = {},
) {
  return {
    api: connectorsApi(),
    projectId: PROJECT_ID,
    name,
    preset: undefined,
    scopes: extra.scopes ?? [],
    choices: extra.choices ?? {},
    servers: [],
    skipped: [],
    yes: true,
    reporter: createReporterRecorder().reporter,
    isTty: true,
    prompt: () => Promise.resolve(true),
  };
}

describe("connect <project connector>", () => {
  test("signs it in with OAuth by its id, with --option choices", async () => {
    const target = await resolveConnectTarget(
      connectInput("acme", { choices: { region: "eu" } }),
    );

    expect(target).toEqual({
      kind: "connect",
      preset: "acme",
      name: "acme",
      choices: { region: "eu" },
      suppliedRedirectUri: null,
    });
  });

  test("a choice the option doesn't list is refused", async () => {
    const error = await rejectionOf(
      resolveConnectTarget(
        connectInput("acme", { choices: { region: "mars" } }),
      ),
    );

    expect(error.message).toBe("--option region must be one of us, eu.");
  });

  test("a supplied client's redirect is listened on", async () => {
    const api = connectorsApi();
    const supplied = connector({
      auth: [method({ suppliedRedirectUri: "http://127.0.0.1:4567/cb" })],
    });
    const target = await resolveConnectTarget({
      ...connectInput("acme"),
      api: { ...api, listConnectors: () => Promise.resolve([supplied]) },
    });

    expect(target).toMatchObject({
      suppliedRedirectUri: "http://127.0.0.1:4567/cb",
    });
  });

  test("a key-only connector points at set-key", async () => {
    const error = await rejectionOf(
      resolveConnectTarget(connectInput("keyed")),
    );

    expect(error.message).toBe(
      "Keyed signs in with a key. Save one with `scarn connections set-key keyed --field token=<secret name>`.",
    );
  });

  test("an orphaned connector is refused", async () => {
    const error = await rejectionOf(resolveConnectTarget(connectInput("gone")));

    expect(error.message).toContain(
      `"gone" is no longer in this project's code, so it can't be connected.`,
    );
  });

  test("--scope is refused, since the definition sets the scopes", async () => {
    const error = await rejectionOf(
      resolveConnectTarget(connectInput("acme", { scopes: ["read"] })),
    );

    expect(error.message).toContain("sets the scopes it asks for");
  });

  test("an unknown name lists the project's connectors too", async () => {
    const error = await rejectionOf(resolveConnectTarget(connectInput("nope")));

    expect(error.message).toContain(
      "Connectors defined in this project's code: acme, keyed.",
    );
  });
});

describe("set-key <project connector>", () => {
  const keyApi = (): KeyConnectionsApi & { saved: string[] } => {
    const saved: string[] = [];
    return {
      saved,
      listConnectors: () => Promise.resolve(CONNECTORS),
      saveKeyConnection: ({ connectorId }) => {
        saved.push(connectorId);
        return Promise.resolve({
          name: connectorId,
          label: "Keyed",
          method: "token",
          optionChoices: {},
          fields: { token: { project: "KEYED_SECRET" } },
          readOnly: null,
        } as never);
      },
      saveCustomKeyConnection: () => Promise.reject(new Error("unused")),
    };
  };
  const input = (connectorId: string) => ({
    projectId: PROJECT_ID,
    connectorId,
    method: undefined,
    fields: ["token=KEYED_SECRET"],
    options: [],
  });

  test("saves a project connector's key connection by its id", async () => {
    const api = keyApi();
    await setKeyConnection(api, input("keyed"));

    expect(api.saved).toEqual(["keyed"]);
  });

  test("an orphaned connector is refused before saving", async () => {
    const api = keyApi();
    const error = await rejectionOf(setKeyConnection(api, input("gone")));

    expect(error.message).toContain("is no longer in this project's code");
    expect(api.saved).toEqual([]);
  });

  test("an unknown id lists catalog and project ids apart", async () => {
    const error = await rejectionOf(setKeyConnection(keyApi(), input("nope")));

    expect(error.message).toBe(
      `There's no connector named "nope". Catalog connectors: notion. Project connectors: acme, keyed.`,
    );
  });
});

describe("overrides with project connectors", () => {
  test("reports a project connector's key variables and options, never the value", () => {
    const keyedWithOption = connector({
      ...KEYED,
      options: ACME.options,
      machineOverrides: 1,
      connection: {
        id: "0198f2c4-0000-7000-8000-000000000001",
        name: "keyed",
        state: "ready",
        reasonCode: null,
        method: "token",
        optionChoices: { region: "eu" },
        fields: null,
      },
    });
    const inputs = projectOverrideInputs([CATALOG, keyedWithOption, GONE]);
    const lines = machineOverrideReport(
      { KEYED_TOKEN: "secret-not-real" },
      inputs.project,
      inputs.connectors,
    );

    expect(lines).toEqual([
      "keyed (Keyed): method token, reads KEYED_TOKEN",
      "  region: eu (from the project's connection)",
      "  1 machine in this project uses its own key for keyed.",
    ]);
    expect(lines.join("\n")).not.toContain("secret-not-real");
  });

  test("skips an orphaned connector", () => {
    const orphanedKey = connector({ ...KEYED, orphaned: true });
    const inputs = projectOverrideInputs([orphanedKey]);

    expect(
      machineOverrideReport(
        { KEYED_TOKEN: "x" },
        inputs.project,
        inputs.connectors,
      ),
    ).toEqual([
      "This machine uses no key of its own: no connector's key variables are all set in .scarn/.env.",
    ]);
  });
});
