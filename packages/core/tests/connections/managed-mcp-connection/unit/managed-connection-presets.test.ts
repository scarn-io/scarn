import { describe, expect } from "bun:test";
import {
  CONNECTORS,
  connectorById,
  connectorTemplateNames,
  isSetOnEachMachine,
  listConnectors,
  resolveConnectorUrl,
} from "@scarn/sdk/connectors";
import {
  MANAGED_CONNECTION_PRESETS,
  managedConnectionDefinitionFromPreset,
  managedConnectionPresetCatalog,
  managedConnectionPresetFor,
  presetIssuerOrigin,
  resolveManagedConnectionPreset,
  type ManagedConnectionPresetEntry,
} from "@/connections/managed-mcp-connection/infra/managed-connection-presets";
import { concurrentTest } from "tests/utils";

describe("managedConnectionPresetFor", () => {
  concurrentTest(
    "resolves a preset by connector id, with the connector's label and URL",
    () => {
      expect(managedConnectionPresetFor("notion")).toEqual({
        label: "Notion",
        resource: "https://mcp.notion.com/mcp",
        issuerOrigin: "https://mcp.notion.com",
        clientRegistration: "cimd",
        removalUrl: "https://www.notion.so/profile/integrations",
        parseIdentity: MANAGED_CONNECTION_PRESETS.notion.parseIdentity,
        requireIssParameter: true,
        revokeReplacedGrants: false,
      });
    },
  );

  concurrentTest(
    "Cloudflare Observability has no identity parser, removal URL or replaced-grant revocation",
    () => {
      const preset = managedConnectionPresetFor("cloudflare-observability");
      expect(preset?.parseIdentity).toBeUndefined();
      expect(preset?.removalUrl).toBeUndefined();
      expect(preset?.requireIssParameter).toBe(false);
      expect(preset?.revokeReplacedGrants).toBe(false);
    },
  );

  concurrentTest("returns null for an unknown key", () => {
    expect(managedConnectionPresetFor("acme")).toBeNull();
    expect(managedConnectionPresetFor("toString")).toBeNull();
    expect(managedConnectionPresetFor("")).toBeNull();
  });

  concurrentTest("returns null for a connector without a preset", () => {
    expect(managedConnectionPresetFor("playwright")).toBeNull();
  });

  concurrentTest("resolves Datadog's URL and issuer from the site", () => {
    expect(
      managedConnectionPresetFor("datadog", { site: "us5.datadoghq.com" }),
    ).toMatchObject({
      label: "Datadog",
      resource: "https://mcp.us5.datadoghq.com/v1/mcp",
      issuerOrigin: "https://mcp.us5.datadoghq.com",
      clientRegistration: "dcr",
    });
    expect(managedConnectionPresetFor("datadog")).toMatchObject({
      resource: "https://mcp.datadoghq.com/v1/mcp",
      issuerOrigin: "https://mcp.datadoghq.com",
    });
  });

  concurrentTest("returns null for a choice the connector doesn't list", () => {
    expect(
      managedConnectionPresetFor("datadog", { site: "evil.example" }),
    ).toBeNull();
    expect(managedConnectionPresetFor("notion", { site: "x" })).toBeNull();
  });

  concurrentTest("GitHub's preset uses the operator's client", () => {
    expect(managedConnectionPresetFor("github-mcp")).toMatchObject({
      label: "GitHub MCP",
      resource: "https://api.githubcopilot.com/mcp/",
      issuerOrigin: "https://github.com",
      clientRegistration: "confidential",
      tokenEndpointAuthMethod: "client_secret_post",
      requireIssParameter: true,
    });
  });

  concurrentTest("still describes Slack's held-back server", () => {
    expect(managedConnectionPresetFor("slack")).toMatchObject({
      clientRegistration: "confidential",
    });
  });
});

describe("resolveManagedConnectionPreset", () => {
  concurrentTest("fills in each option's default", () => {
    expect(resolveManagedConnectionPreset("notion")).toMatchObject({
      status: "ok",
      optionChoices: {},
    });
  });

  concurrentTest(
    "Datadog's and Airtable's OAuth are held back, at any site",
    () => {
      for (const site of Object.keys(
        CONNECTORS.datadog.options["site"]?.choices ?? {},
      )) {
        expect(
          resolveManagedConnectionPreset("datadog", { site }),
        ).toMatchObject({ status: "unavailable" });
      }
      const airtable = resolveManagedConnectionPreset("airtable");
      if (airtable.status !== "unavailable") {
        throw new Error(`airtable resolved as ${airtable.status}`);
      }
      expect(airtable.message).toContain("Airtable");
    },
  );

  concurrentTest("Slack's OAuth is held back; GitHub's resolves", () => {
    const slack = resolveManagedConnectionPreset("slack");
    if (slack.status !== "unavailable") {
      throw new Error(`slack resolved as ${slack.status}`);
    }
    expect(slack.message).toContain("Slack");
    expect(resolveManagedConnectionPreset("github-mcp")).toMatchObject({
      status: "ok",
      preset: { clientRegistration: "confidential" },
    });
  });

  concurrentTest("rejects an unknown option or choice", () => {
    expect(
      resolveManagedConnectionPreset("datadog", { site: "evil.example" }),
    ).toMatchObject({ status: "invalid_choice" });
    expect(
      resolveManagedConnectionPreset("datadog", { region: "us" }),
    ).toMatchObject({ status: "invalid_choice" });
  });

  concurrentTest("is unknown for a key with no preset", () => {
    expect(resolveManagedConnectionPreset("playwright")).toEqual({
      status: "unknown",
    });
    expect(resolveManagedConnectionPreset("acme")).toEqual({
      status: "unknown",
    });
  });
});

describe("presetIssuerOrigin", () => {
  concurrentTest("is null for a choice listed as unverified", () => {
    const entry = {
      issuer: {
        option: "site",
        origins: { a: "https://a.example" },
        unverified: ["b"],
      },
    };
    expect(presetIssuerOrigin(entry, { site: "a" })).toBe("https://a.example");
    expect(presetIssuerOrigin(entry, { site: "b" })).toBeNull();
  });
});

/**
 * Decision 6: core's presets and the SDK's connectors pair up. Every
 * connector with an `oauth` method has a preset keyed by
 * its id, and every preset has such a connector. A local connector
 * (Playwright) can't use a connection, lists no `oauth` method and so has no
 * preset.
 */
describe("connector catalog pairing", () => {
  const presetKeys = Object.keys(MANAGED_CONNECTION_PRESETS);
  const presetEntry = (key: string): ManagedConnectionPresetEntry | undefined =>
    (
      MANAGED_CONNECTION_PRESETS as Record<string, ManagedConnectionPresetEntry>
    )[key];

  concurrentTest("every preset is keyed by a catalog connector id", () => {
    expect(
      presetKeys.filter((key) => connectorById(key) === undefined),
    ).toEqual([]);
  });

  concurrentTest(
    "every connector with an oauth method has a preset, and only those",
    () => {
      const signsInWithOAuth = listConnectors()
        .filter((connector) =>
          Object.values(connector.auth ?? {}).some(
            (method) => method.type === "oauth",
          ),
        )
        .map((connector) => connector.id)
        .sort();
      expect([...presetKeys].sort()).toEqual(signsInWithOAuth);
    },
  );

  concurrentTest("a local connector has no preset", () => {
    for (const connector of listConnectors()) {
      if (isSetOnEachMachine(connector)) {
        expect(presetKeys).not.toContain(connector.id);
      }
    }
  });

  concurrentTest(
    "an issuer keyed by an option names an origin, or lists as unverified, every choice of an option the URL uses",
    () => {
      for (const key of presetKeys) {
        const connector = connectorById(key);
        const entry = presetEntry(key);
        if (connector?.backend?.type !== "mcp-remote" || entry === undefined) {
          throw new Error(`${key} needs a remote connector and a preset`);
        }
        const urlOptions = [
          ...new Set(connectorTemplateNames(connector.backend.url)),
        ];
        if ("origin" in entry.issuer) {
          expect({ key, urlOptions }).toEqual({ key, urlOptions: [] });
          continue;
        }
        const { option, origins, unverified } = entry.issuer;
        expect({ key, option, inUrl: urlOptions.includes(option) }).toEqual({
          key,
          option,
          inUrl: true,
        });
        expect(urlOptions).toHaveLength(1);
        const choices = Object.keys(connector.options[option]?.choices ?? {});
        const verified = Object.keys(origins);
        expect({
          key,
          both: verified.filter((c) => unverified.includes(c)),
        }).toEqual({ key, both: [] });
        expect({ key, covered: [...verified, ...unverified].sort() }).toEqual({
          key,
          covered: [...choices].sort(),
        });
      }
    },
  );

  concurrentTest("every issuer origin is a bare https origin", () => {
    for (const key of presetKeys) {
      const entry = presetEntry(key);
      const origins =
        entry === undefined
          ? []
          : "origin" in entry.issuer
            ? [entry.issuer.origin]
            : Object.values(entry.issuer.origins);
      for (const origin of origins) {
        expect(origin === undefined ? "" : new URL(origin).origin).toBe(
          origin ?? "missing",
        );
        expect(origin?.startsWith("https://")).toBe(true);
      }
    }
  });

  concurrentTest("Datadog has a verified issuer for every site", () => {
    const { issuer } = MANAGED_CONNECTION_PRESETS.datadog;
    expect(issuer.unverified).toEqual([]);
    for (const site of Object.keys(
      CONNECTORS.datadog.options["site"]?.choices ?? {},
    )) {
      expect(issuer.origins[site as keyof typeof issuer.origins]).toBe(
        `https://mcp.${site}`,
      );
    }
  });

  concurrentTest(
    "each preset resolves its connector's URL for every choice",
    () => {
      for (const key of presetKeys) {
        const connector = connectorById(key);
        const entry = presetEntry(key);
        if (connector === undefined || entry === undefined)
          throw new Error(key);
        const { issuer } = entry;
        const choiceSets =
          "origin" in issuer
            ? [{}]
            : Object.keys(connector.options[issuer.option]?.choices ?? {}).map(
                (choice) => ({ [issuer.option]: choice }),
              );
        for (const choices of choiceSets) {
          const resolved = managedConnectionPresetFor(key, choices);
          if (resolved === null) continue;
          expect(resolved.resource).toBe(
            resolveConnectorUrl(connector, choices) ?? "",
          );
          expect(resolved.label).toBe(connector.label);
        }
      }
    },
  );
});

describe("managedConnectionDefinitionFromPreset", () => {
  concurrentTest("names the connection after the preset by default", () => {
    expect(managedConnectionDefinitionFromPreset("notion")).toEqual({
      name: "notion",
      label: "Notion",
      preset: "notion",
      server: {
        resource: "https://mcp.notion.com/mcp",
        issuerOrigin: "https://mcp.notion.com",
        clientRegistration: "cimd",
      },
    });
  });

  concurrentTest("fills in a DCR server for Cloudflare Observability", () => {
    expect(
      managedConnectionDefinitionFromPreset("cloudflare-observability"),
    ).toEqual({
      name: "cloudflare-observability",
      label: "Cloudflare Observability",
      preset: "cloudflare-observability",
      server: {
        resource: "https://observability.mcp.cloudflare.com/mcp",
        issuerOrigin: "https://observability.mcp.cloudflare.com",
        clientRegistration: "dcr",
      },
    });
  });

  concurrentTest(
    "fills in Stripe's root-path resource and separate issuer",
    () => {
      expect(managedConnectionDefinitionFromPreset("stripe").server).toEqual({
        resource: "https://mcp.stripe.com",
        issuerOrigin: "https://access.stripe.com",
        clientRegistration: "dcr",
      });
    },
  );

  concurrentTest(
    "copies Atlassian's narrowed scopes onto the v2 server",
    () => {
      expect(managedConnectionDefinitionFromPreset("atlassian").server).toEqual(
        {
          resource: "https://mcp.atlassian.com/v2/mcp",
          issuerOrigin: "https://auth.atlassian.com",
          clientRegistration: "cimd",
          scopes: [
            "read:me",
            "read:account",
            "offline_access",
            "read:jira:agent-interface",
            "search:jira:agent-interface",
          ],
        },
      );
    },
  );

  concurrentTest("every listed preset has a valid resource URL", () => {
    for (const { key } of managedConnectionPresetCatalog.list()) {
      expect(() =>
        managedConnectionDefinitionFromPreset(
          key as keyof typeof MANAGED_CONNECTION_PRESETS,
        ),
      ).not.toThrow();
    }
  });

  concurrentTest(
    "every preset registers its own client or is marked confidential, and none carries a client ID or secret",
    () => {
      for (const preset of Object.values(MANAGED_CONNECTION_PRESETS)) {
        expect(["cimd", "dcr", "confidential"]).toContain(
          preset.clientRegistration,
        );
        expect(Object.keys(preset)).not.toContain("clientId");
        expect(Object.keys(preset)).not.toContain("clientSecret");
      }
    },
  );

  concurrentTest("throws for a preset OAuth can't be started from", () => {
    expect(() => managedConnectionDefinitionFromPreset("datadog")).toThrow();
    expect(() => managedConnectionDefinitionFromPreset("slack")).toThrow();
  });

  concurrentTest("a confidential preset's server names its client key", () => {
    expect(managedConnectionDefinitionFromPreset("github-mcp").server).toEqual({
      resource: "https://api.githubcopilot.com/mcp",
      issuerOrigin: "https://github.com",
      clientRegistration: "confidential",
      confidentialConnector: "github",
    });
  });

  concurrentTest("uses the given name", () => {
    const definition = managedConnectionDefinitionFromPreset(
      "notion",
      "team-notion",
    );
    expect(definition.name).toBe("team-notion");
    expect(definition.label).toBe("Notion");
    expect(definition.preset).toBe("notion");
  });
});

describe("managedConnectionPresetCatalog", () => {
  concurrentTest(
    "lists the presets OAuth can be started from, under their connector ids",
    () => {
      expect(
        managedConnectionPresetCatalog.list().map(({ key }) => key),
      ).toEqual([
        ...["notion", "cloudflare-observability", "linear", "sentry", "neon"],
        ...["posthog", "stripe", "netlify", "atlassian", "github-mcp"],
        ...["google-docs", "google-sheets", "google-slides"],
        ...["gitlab", "supabase", "grafana", "pagerduty"],
      ]);
      for (const { key, preset } of managedConnectionPresetCatalog.list()) {
        expect<object | null>(preset).toEqual(managedConnectionPresetFor(key));
      }
    },
  );

  concurrentTest("gets a preset like managedConnectionPresetFor", () => {
    expect(managedConnectionPresetCatalog.get("notion")).toEqual(
      managedConnectionPresetFor("notion"),
    );
    expect(managedConnectionPresetCatalog.get("toString")).toBeNull();
  });
});
