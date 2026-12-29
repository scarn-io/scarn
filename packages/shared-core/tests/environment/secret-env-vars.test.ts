import { describe, expect, test } from "bun:test";
import { resolveEnvironment } from "../../src/environment";

const githubToken = {
  name: "GITHUB_TOKEN",
  source: "secret",
  secretName: "GH_BOT_TOKEN",
  applies: "agent",
} as const;

describe("environment secret vars", () => {
  test("resolveEnvironment carries secret vars through unresolved", async () => {
    const deps = { devcontainerExists: () => Promise.resolve(false) };

    expect(
      await resolveEnvironment(deps, {
        kind: "named",
        name: "frontend",
        version: 1,
        content: {
          runtime: { kind: "host" },
          vars: [
            {
              name: "GITHUB_TOKEN",
              source: "secret",
              secretName: "GH_BOT_TOKEN",
            },
          ],
        },
      }),
    ).toEqual({
      source: "named",
      name: "frontend",
      runtime: { kind: "host" },
      envVars: [githubToken],
    });
    expect(
      await resolveEnvironment(deps, {
        kind: "inline",
        runtime: { kind: "host" },
        envJson: [githubToken],
      }),
    ).toEqual({
      source: "inline",
      runtime: { kind: "host" },
      envVars: [githubToken],
    });
  });
});
