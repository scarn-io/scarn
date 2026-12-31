import { describe, expect, test } from "bun:test";
import { environmentFitsStep } from "@/tasks/task/domain/environment-fits-step";

const image = { kind: "image", ref: "ghcr.io/acme/agent:1" } as const;

describe("environmentFitsStep", () => {
  test("rejects a code step on an image runtime", () => {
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

  test.each(["agent", "mcp_tool"] as const)(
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
