import { z } from "zod";
import { setupSchema } from "@scarn/core/pipeline-definitions/setup/contracts/setup-contracts";
import {
  builderSessionInputSchema,
  saveBuilderSessionResultSchema,
} from "./builder-bundle-contracts";

/** `POST /projects/:projectId/builder/sessions/:sessionId/save`. */
export const saveBuilderSessionBodySchema = z.object({
  /**
   * The custom setup's base key, when Save creates one; defaults to the
   * session's pipeline key. A library setup's base key is its pick's, and an
   * existing setup keeps its own.
   */
  baseKey: z.string().trim().min(1).optional(),
});

export const saveBuilderSessionInputSchema = builderSessionInputSchema.extend(
  saveBuilderSessionBodySchema.shape,
);

/** What Save made active, and the setup that now owns it. */
export const saveBuilderSessionSetupResultSchema =
  saveBuilderSessionResultSchema.extend({ setup: setupSchema });

export type SaveBuilderSessionBody = z.input<typeof saveBuilderSessionBodySchema>;
export type SaveBuilderSessionInput = z.input<
  typeof saveBuilderSessionInputSchema
>;
export type SaveBuilderSessionSetupResult = z.infer<
  typeof saveBuilderSessionSetupResultSchema
>;
