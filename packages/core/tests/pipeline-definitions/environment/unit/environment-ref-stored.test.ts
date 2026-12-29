import { describe, expect, test } from "bun:test";
import type { SummarizableStep } from "@scarn/shared-core/pipelines";
import type { z } from "zod";
import {
  environmentRefReadSchema,
  environmentRefSchema,
} from "@/pipeline-definitions/environment/contracts/environment-ref";

describe("persisted environment refs", () => {
  test.each([
    { name: "HOME" },
    { name: "lowercase" },
    { name: "A".repeat(129) },
    { value: "x".repeat(4097) },
    { secret: true },
    { futureKey: "ignored" },
  ])(
    "read refs accept historical vars while new writes reject %j",
    (change) => {
      const ref = {
        kind: "inline",
        envJson: [
          {
            name: "TOKEN",
            source: "value",
            value: "literal",
            secret: false,
            ...change,
          },
        ],
      };
      expect(environmentRefReadSchema.safeParse(ref).success).toBe(true);
      expect(environmentRefSchema.safeParse(ref).success).toBe(false);
    },
  );
});

const _storedEnvironmentSummarizes = (
  environment: z.output<typeof environmentRefReadSchema>,
): SummarizableStep["environment"] => environment;
void _storedEnvironmentSummarizes;
