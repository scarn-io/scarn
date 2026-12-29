import { inlineEnvironment } from "./inline-environment";
import { describe, expect, test } from "bun:test";
import { Env, defineStep } from "../src";

describe("Env.secret", () => {
  test("takes the variable name from the key and keeps the secret name", () => {
    const spec = defineStep({
      key: "s",
      name: "S",
      environment: {
        vars: () => ({
          GITHUB_TOKEN: Env.secret("GH_BOT_TOKEN"),
          SETUP_TOKEN: Env.secret("SETUP_TOKEN", { applies: "setup" }),
        }),
      },
      agentPrompt: ({ env }) => {
        // @ts-expect-error project secrets are dropped from the prompt env
        void env.GITHUB_TOKEN;
        return "go";
      },
    });
    expect(inlineEnvironment(spec.environment)?.envJson).toEqual([
      { name: "GITHUB_TOKEN", source: "secret", secretName: "GH_BOT_TOKEN" },
      {
        name: "SETUP_TOKEN",
        source: "secret",
        secretName: "SETUP_TOKEN",
        applies: "setup",
      },
    ]);
  });
});
