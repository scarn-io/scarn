import { describe, expect, test } from "bun:test";
import { z } from "zod";
import { Repo, defineStep } from "../src";
import { compileRepo } from "../src/steps/repo";

describe("compileRepo — message", () => {
  const compile = (message: string) =>
    compileRepo(Repo.readWrite({ message }), { stepKey: "s" });

  test("passes the message through; the server checks its format at push", () => {
    expect(compile("a".repeat(500))).toEqual({
      mode: "readWrite",
      message: "a".repeat(500),
    });
    expect(compile("fix {{workItem.title}}")).toEqual({
      mode: "readWrite",
      message: "fix {{workItem.title}}",
    });
  });

  test("a ticket key bound into the step's input compiles", () => {
    const step = defineStep({
      key: "s",
      name: "S",
      agentPrompt: "go",
      input: z.object({ ticketKey: z.string() }),
      repo: ({ input }) =>
        Repo.readWrite({
          baseBranch: `feature/${input.ticketKey}`,
          message: `${input.ticketKey}: done`,
        }),
    });
    expect(step.repo).toEqual({
      mode: "readWrite",
      baseBranch: "feature/{{input.ticketKey}}",
      message: "{{input.ticketKey}}: done",
    });
  });
});
