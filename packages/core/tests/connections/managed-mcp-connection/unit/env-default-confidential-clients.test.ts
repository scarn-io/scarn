import { describe, expect, test } from "bun:test";
import {
  defaultConfidentialClientsFromEnv,
  EnvDefaultConfidentialClients,
} from "@/connections/managed-mcp-connection/infra/env-default-confidential-clients";
import { InMemoryConfidentialClients } from "tests/connections/support/in-memory-confidential-clients";

const GITHUB_APP = { clientId: "Iv-app", clientSecret: "app-secret" };

describe("defaultConfidentialClientsFromEnv", () => {
  test("github uses the GitHub App's client, trimmed", () => {
    expect(
      defaultConfidentialClientsFromEnv({
        GITHUB_APP_CLIENT_ID: " Iv-app ",
        GITHUB_APP_CLIENT_SECRET: "app-secret\n",
      }),
    ).toEqual({ github: GITHUB_APP });
  });

  test("no default without both the client ID and secret", () => {
    expect(
      defaultConfidentialClientsFromEnv({ GITHUB_APP_CLIENT_ID: "Iv-app" }),
    ).toEqual({});
    expect(
      defaultConfidentialClientsFromEnv({
        GITHUB_APP_CLIENT_ID: "  ",
        GITHUB_APP_CLIENT_SECRET: "app-secret",
      }),
    ).toEqual({});
  });
});

describe("EnvDefaultConfidentialClients", () => {
  test("a connector with no saved client uses its default", async () => {
    const clients = new EnvDefaultConfidentialClients(
      new InMemoryConfidentialClients(),
      { github: GITHUB_APP },
    );

    expect(await clients.clientIdFor("github")).toBe("Iv-app");
    const credentials = await clients.credentialsFor("github");
    expect(credentials?.clientId).toBe("Iv-app");
    expect(credentials?.revealSecret()).toBe("app-secret");
  });

  test("a saved client wins over the default", async () => {
    const clients = new EnvDefaultConfidentialClients(
      new InMemoryConfidentialClients({
        github: { clientId: "Iv-saved", clientSecret: "saved-secret" },
      }),
      { github: GITHUB_APP },
    );

    expect(await clients.clientIdFor("github")).toBe("Iv-saved");
    expect((await clients.credentialsFor("github"))?.revealSecret()).toBe(
      "saved-secret",
    );
  });

  test("a connector with neither has no client", async () => {
    const clients = new EnvDefaultConfidentialClients(
      new InMemoryConfidentialClients(),
      { github: GITHUB_APP },
    );

    expect(await clients.clientIdFor("slack")).toBeNull();
    expect(await clients.credentialsFor("slack")).toBeNull();
    expect(await clients.clientIdFor("constructor")).toBeNull();
  });

  test("removing the saved client goes back to the default", async () => {
    const clients = new EnvDefaultConfidentialClients(
      new InMemoryConfidentialClients(),
      { github: GITHUB_APP },
    );

    await clients.save("github", "Iv-saved", "saved-secret");
    expect(await clients.clientIdFor("github")).toBe("Iv-saved");
    expect(await clients.remove("github")).toBe(true);
    expect(await clients.clientIdFor("github")).toBe("Iv-app");
    expect(await clients.remove("github")).toBe(false);
  });
});
