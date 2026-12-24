import { describe, expect } from "bun:test";
import { environmentFitsStep } from "@/tasks/task/domain/environment-fits-step";
import { concurrentTest } from "tests/utils";

const image = { kind: "image", ref: "ghcr.io/acme/agent:1" } as const;

describe("environmentFitsStep", () => {
  concurrentTest("rejects a code step on an image runtime", () => {
    const error = environmentFitsStep({
      name: "ci",
      content: { runtime: image },
      stepKind: "code",
      stepConfig: null,
    });
    expect(error?.code).toBe("ENVIRONMENT_OVERRIDE_INCOMPATIBLE");
    expect(error?.meta).toEqual({
      name: "ci",
      reason: "code_step_image_runtime",
    });
    expect(error?.message).toContain("can't run on an image runtime");
  });

  concurrentTest.each(["agent", "mcp_tool"] as const)(
    "accepts a %s step on an image runtime",
    (stepKind) => {
      expect(
        environmentFitsStep({
          name: "ci",
          content: { runtime: image },
          stepKind,
          stepConfig: null,
        }),
      ).toBeNull();
    },
  );
});
